import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { validatePrivacy } from "./protection.ts";
export type Approval = {
	name: string;
	to: string;
	task: string;
	requestId: string;
	from?: string;
	minutes?: number;
	centsPerMinute?: number;
	purpose?: "notification" | "inquiry";
};
export function approvalKey({ name, to, task, requestId, from, minutes = 3, centsPerMinute, purpose }: Approval) {
	return JSON.stringify([name, to, task, requestId, from, minutes, centsPerMinute, purpose]);
}
export function terms({ from, minutes = 3, centsPerMinute, purpose }: Approval) {
	const cost =
		centsPerMinute === undefined
			? "Cost unknown"
			: `Estimated at ${centsPerMinute} cents/min (${minutes * centsPerMinute} cents for the full duration)`;
	return `From: ${from ?? "Bland default"}. Duration limit: ${minutes} min. Purpose: ${purpose ?? "inquiry or notification per task"}. ${cost}. Actual charges may vary.`;
}
const ttl = 5 * 60_000;
const directory = (home: string) => join(home, ".local", "state", "relay-calls", "approvals");
export function validateApproval({ name, to, task, requestId, from, minutes = 3, centsPerMinute, purpose }: Approval) {
	if (
		(from !== undefined && (typeof from !== "string" || !/^\+[1-9]\d{7,14}$/.test(from) || from === to)) ||
		!Number.isInteger(minutes) ||
		minutes < 1 ||
		minutes > 120 ||
		(centsPerMinute !== undefined &&
			(!Number.isSafeInteger(centsPerMinute) ||
				centsPerMinute < 1 ||
				!Number.isSafeInteger(minutes * centsPerMinute))) ||
		(purpose !== undefined && purpose !== "notification" && purpose !== "inquiry") ||
		/[\p{Cf}\p{Zl}\p{Zp}]/u.test(name + task) ||
		typeof name !== "string" ||
		!name.trim() ||
		!/^\P{Cc}{1,80}$/u.test(name) ||
		typeof to !== "string" ||
		!/^\+[1-9]\d{7,14}$/.test(to) ||
		typeof task !== "string" ||
		!task.trim() ||
		task.length > 1500 ||
		/[{}\p{Cc}]/u.test(task) ||
		typeof requestId !== "string" ||
		!/^[-\w]{8,80}$/.test(requestId)
	)
		throw Error("Invalid approval inputs.");
	validatePrivacy(name, []);
	validatePrivacy(task, []);
}
function file(home: string, args: Approval) {
	validateApproval(args);

	return join(directory(home), createHash("sha256").update(approvalKey(args)).digest("hex"));
}

async function checkDirectory(home: string) {
	const dir = await lstat(directory(home));
	if (!dir.isDirectory() || dir.mode & 0o077) throw Error("Private approval directory required.");
}

export async function consumeApproval(home: string, args: Approval): Promise<void> {
	try {
		const path = file(home, args);
		await checkDirectory(home);
		const entry = await lstat(path);
		if (entry.isFile() && !(entry.mode & 0o077) && entry.size === 0) {
			// Only the winner of unlink may proceed. Expired matches are discarded too.
			await unlink(path);
			const age = Date.now() - Math.floor(entry.mtimeMs);
			if (age >= 0 && age < ttl) return;
		}
	} catch {
		/* Never expose paths or distinguish missing from inaccessible grants. */
	}
	throw Error(
		"Destination not permitted. A matching unexpired one-time approval is required. Check chatApproval via check({}) or ask the user to run node approval.ts personally.",
	);
}

// Local CLI workflow only. No grant operation is registered with the worker.
export async function promptApproval(
	home: string,
	ask: (prompt: string) => Promise<string>,
	settings?: (name: string) => Pick<Approval, "from" | "minutes" | "centsPerMinute" | "purpose">,
) {
	const args = {
		name: await ask("Exact profile name: "),
		to: await ask("Destination (+country code and number): "),
		task: await ask("Exact single-line task (no secrets, payment details or braces): "),
		requestId: randomUUID(),
	};
	const effective = { ...args, ...settings?.(args.name) };
	const path = file(home, effective);
	if (
		(await ask(
			`Authorize ONE paid AI call within five minutes?\n${terms(effective)}\n${JSON.stringify(args, null, 2)}\nType approve to confirm: `,
		)) !== "approve"
	)
		return;
	await mkdir(directory(home), { recursive: true, mode: 0o700 });
	await checkDirectory(home);
	await writeFile(path, "", { flag: "wx", mode: 0o600 });
	return args;
}
