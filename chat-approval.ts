import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Context } from "@earendil-works/pi-roam/v1";
import { inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import type { ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import { type Approval, validateApproval } from "./grants.ts";

export const digest = (s: string) => createHash("sha256").update(s).digest("hex");
export function preview(a: Approval) {
	return `One paid call to ${a.to} (${a.name}):\n\n${a.task}\n\nReply **Approve** within five minutes to place this call once.`;
}
export class PreviewRequired extends Error {
	readonly text: string;
	constructor(text: string) {
		super("Chat approval required. No call placed.");
		this.text = text;
	}
}
const owner = async () =>
	(await readFile(join(homedir(), ".config", "relay-calls", "chat-approver"), "utf8").catch(() => "")).trim();
// Read trusted author metadata, not sender tags, prompt text, tool outputs, or model-supplied identity.
async function latest(api: ToolExecutionApi, ctx: Context) {
	const conversationId = api.conversationId;
	return api.commit(async (tx) => {
		const { items } = await tx.scanEntries({ conversationId }, 128);
		const inputs = items.filter(
			(r) => r.model?.[0]?.role === "user" || r.kind === "pi.reset" || r.kind === "pi.compaction",
		);
		const input = inputs[0];
		if (!input || input.conversationId !== conversationId) return;
		const index = items.indexOf(input);
		const author = inputAuthor(input);
		const m = input.model?.[0];
		if (author?.kind !== "person" || m?.role !== "user" || typeof m.content === "string") return;
		const parts = saidParts(m.content, input);
		const reply = parts.length === 1 && parts[0]?.type === "text" ? parts[0].text.trim() : "";
		const prior = items.slice(index + 1).find((r) => r.model?.length);
		const previous = prior?.model?.[0];
		const shown =
			previous?.role === "assistant"
				? previous.content
						.map((p) => (p.type === "text" ? p.text : ""))
						.join("")
						.trim()
				: "";
		return {
			precedingInput: inputs[1]?.id,
			person: digest(author.person),
			entry: input.id,
			reply,
			shown,
			prior: prior?.id ?? 0,
		};
	}, ctx);
}
export async function pairingFingerprint(api: ToolExecutionApi, ctx: Context) {
	const input = await latest(api, ctx);
	if (!input) throw Error("Ask directly from your personal Pi chat.");
	return input.person;
}
// Each live worker owns a separate map. A reload or restart invalidates previews.
export function chatApprovals(approver = owner, clock = Date.now) {
	const pending = new Map<number, { fingerprint: string; expires: number; entry: number }>();
	return async (api: ToolExecutionApi, ctx: Context, a: Approval) => {
		const expected = await approver();
		if (!expected) return false;
		const history = await latest(api, ctx);
		if (!history || history.person !== expected) return false;
		validateApproval(a);
		if (/[`<>[\]\\*_~\p{Cf}\p{Zl}\p{Zp}]/u.test(a.task) || !/^[\w-]+$/.test(a.name))
			throw Error("Use plain text for chat approval.");
		const conversationId = api.conversationId;
		const now = clock();
		for (const [id, p] of pending) if (p.expires <= now) pending.delete(id);
		const fingerprint = digest(JSON.stringify([expected, a.name, a.to, a.task, a.requestId]));
		const old = pending.get(conversationId);
		pending.delete(conversationId);
		if (
			old &&
			old.fingerprint === fingerprint &&
			history.precedingInput === old.entry &&
			history.prior > old.entry &&
			history.entry > history.prior &&
			/^approve[.!]?$/i.test(history.reply) &&
			history.shown === preview(a)
		)
			return true;
		if (/^(no|deny|decline|cancel|stop)[.!]?$/i.test(history.reply)) throw Error("Call declined. Do not retry.");
		pending.set(conversationId, { fingerprint, entry: history.entry, expires: now + 300000 });
		throw new PreviewRequired(preview(a));
	};
}
