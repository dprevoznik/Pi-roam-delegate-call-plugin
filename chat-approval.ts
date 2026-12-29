import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Context } from "@earendil-works/pi-roam/v1";
import { INPUT_ENTRY, inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import type { ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import { type Approval, approvalKey, validateApproval } from "./grants.ts";

export const digest = (s: string) => createHash("sha256").update(s).digest("hex");
export function preview(a: Approval) {
	const caller = a.from ? `••••${a.from.slice(-4)}` : "Bland default";
	const minutes = a.minutes ?? 3;
	const cost =
		a.centsPerMinute === undefined
			? "Cost unknown"
			: `Est. ${minutes * a.centsPerMinute}¢ for ${minutes} min at ${a.centsPerMinute}¢/min; actual charges may vary`;
	return `📞 **Approve one paid call?**

**To:** ${a.to} (${a.name})\n\n**Caller ID:** ${caller}\n\n**Limit:** ${minutes} min · ${cost}\n\n**Voicemail:** Hang up

**AI task${a.purpose ? ` (${a.purpose})` : ""}:** ${a.task}

Reply **Approve** or **Decline** within five minutes.`;
}
export class PreviewRequired extends Error {
	readonly text: string;
	constructor(text: string) {
		super("Chat approval required. No call placed.");
		this.text = text;
	}
}
type Pairing = { fingerprint: string; generation: string };
async function owner(): Promise<Pairing | undefined> {
	const dir = join(homedir(), ".config", "relay-calls");
	const path = join(dir, "chat-approver");
	try {
		const parent = await lstat(dir);
		const file = await lstat(path, { bigint: true });
		if (!parent.isDirectory() || parent.mode & 0o077 || !file.isFile() || file.mode & 0o077n || file.size > 1024n)
			throw Error("Private pairing required");
		const raw = (await readFile(path, "utf8")).trim();
		const id = /^[0-9a-f]{64}$/;
		const version = `${file.ino}:${file.ctimeNs}`;
		if (id.test(raw)) return { fingerprint: raw, generation: version };
		const { fingerprint, generation } = JSON.parse(raw);
		if (
			typeof fingerprint !== "string" ||
			!id.test(fingerprint) ||
			typeof generation !== "string" ||
			!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(generation)
		)
			throw Error("Invalid pairing");
		return { fingerprint, generation: `${generation}:${version}` };
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
		throw Error("Pairing unavailable");
	}
}
export async function pairingStatus(api: ToolExecutionApi, ctx: Context): Promise<string> {
	try {
		const expected = await owner();
		if (!expected) return "disabled";
		const history = await latest(api, ctx);
		return !history ? "unavailable" : history.person === expected.fingerprint ? "paired" : "mismatch";
	} catch {
		return "unavailable";
	}
}
// Read trusted author metadata, not sender tags, prompt text, tool outputs, or model-supplied identity.
async function latest(api: ToolExecutionApi, ctx: Context) {
	const conversationId = api.conversationId;
	return api.commit(async (tx) => {
		const { items } = await tx.scanEntries({ conversationId }, 128);
		const inputs = items.filter(
			(r) => r.model?.some((m) => m.role === "user") || r.kind === "pi.reset" || r.kind === "pi.compaction",
		);
		const input = inputs[0];
		if (!input || input.kind !== INPUT_ENTRY || input.model?.length !== 1 || input.conversationId !== conversationId)
			return;
		const index = items.indexOf(input);
		const author = inputAuthor(input);
		const m = input.model?.[0];
		if (author?.kind !== "person" || m?.role !== "user" || typeof m.content === "string") return;
		const parts = saidParts(m.content, input);
		const reply = parts.length === 1 && parts[0]?.type === "text" ? parts[0].text.trim() : "";
		const prior = items.slice(index + 1).find((r) => r.model?.length);
		const previous = prior?.model?.[0];
		const shown =
			previous?.role === "assistant" &&
			prior?.model?.length === 1 &&
			prior.conversationId === conversationId &&
			previous.stopReason === "stop" &&
			previous.content.filter((p) => p.type === "text").length === 1 &&
			previous.content.every((p) => p.type === "text" || p.type === "thinking")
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
export function chatApprovals(approver: () => Promise<string | Pairing | undefined> = owner, clock = Date.now) {
	const pending = new Map<number, { fingerprint: string; expires: number; entry: number }>();
	return async (api: ToolExecutionApi, ctx: Context, a: Approval) => {
		const conversationId = api.conversationId;
		const history = await latest(api, ctx).catch(() => undefined);
		const expected = await approver().catch(() => undefined);
		if (
			!expected ||
			!history ||
			history.person !== (typeof expected === "string" ? expected : expected.fingerprint)
		) {
			pending.delete(conversationId);
			return false;
		}
		validateApproval(a);
		if (/[`<>[\]\\*_~\p{Cf}\p{Zl}\p{Zp}]/u.test(a.task) || !/^[\w-]+$/.test(a.name))
			throw Error("Use plain text for chat approval.");
		const now = clock();
		for (const [id, p] of pending) if (p.expires <= now) pending.delete(id);
		const fingerprint = digest(JSON.stringify([expected, approvalKey(a)]));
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
