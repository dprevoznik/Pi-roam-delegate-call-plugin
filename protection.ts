import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Field } from "./extract.ts";

// Catch common mistakes, not a substitute for reviewing permitted disclosures.
function sensitive(raw: string) {
	const text = raw.normalize("NFKC").replace(/\p{Cf}/gu, "");
	if (/\b(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|AKIA)[\w-]+/i.test(text)) return true;
	const words = text
		.replace(/([a-z])([A-Z])/g, "$1 $2")
		.replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
		.replace(/[_\s-]+/g, " ");
	return (
		/\b(?:pass ?(?:word|code|phrase)s?|pwd|pins?|otp|totp|cvv2?|cvc2?|ssn|iban|secrets?|credentials?|tokens?|bearer|(?:api|private|access) ?keys?|verification codes?|(?:verification|security|login|access|auth|one time|2fa|mfa) ?codes?|social security|bank accounts?|(?:routing|account|card) ?(?:numbers?|num|no|details?|balance)|(?:payment|bank|card) (?:details?|info(?:rmation)?)|date of birth|dob)(?![a-z])/i.test(
			words,
		) ||
		/\b(?:my|your|their) (?:credit |debit )?card\b/i.test(words) ||
		/\d(?:[ .]*\d){12}|\b\d{3}[ .-]?\d{2}[ .-]?\d{4}\b/.test(words)
	);
}

export function validatePrivacy(task: string, fields: Field[]): void {
	if (sensitive(task) || fields.some(({ name, description }) => sensitive(name) || sensitive(description)))
		throw Error("Invalid input: omit sensitive information, credentials and financial details.");
}

export function sanitizeResult(s: string): string {
	const text = s.normalize("NFKC").replace(/\p{Cf}/gu, "");
	return sensitive(text) || /[^\s@]@[^\s@]+|\d(?:[\s().-]*\d){9}|\b\d{3}[-.]\d{4}\b|\+\d{8,15}\b/.test(text)
		? "[redacted]"
		: s;
}

class Denied extends Error {}

// One writer transaction across all profiles and worker processes in this home.
async function transaction(home: string, to: string, action: (db: DatabaseSync, id: string) => void) {
	if (!/^\+[1-9]\d{7,14}$/.test(to)) throw Error("Invalid recipient.");
	const id = createHash("sha256").update(to).digest("hex");
	try {
		const dir = join(home, ".local", "state", "relay-calls", "recipients");
		await mkdir(dir, { recursive: true, mode: 0o700 });
		const folder = await lstat(dir);
		if (!folder.isDirectory() || folder.mode & 0o077) throw Error();
		const path = join(dir, "state.sqlite");
		try {
			await writeFile(path, "", { flag: "wx", mode: 0o600 });
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		}
		const file = await lstat(path);
		if (!file.isFile() || file.mode & 0o077) throw Error();
		const db = new DatabaseSync(path, { timeout: 2000 });
		try {
			db.exec(`
				BEGIN IMMEDIATE;
				CREATE TABLE IF NOT EXISTS suppressed (id TEXT PRIMARY KEY) STRICT;
				CREATE TABLE IF NOT EXISTS cooldown (
					id TEXT PRIMARY KEY,
					until_ms INTEGER NOT NULL,
					reservation TEXT NOT NULL
				) STRICT;
			`);
			action(db, id);
			db.exec("COMMIT");
		} finally {
			db.close();
		}
	} catch (error) {
		if (error instanceof Denied) throw error;
		throw Error("Could not access private recipient protections.");
	}
}

function check(db: DatabaseSync, id: string) {
	if (db.prepare("SELECT 1 FROM suppressed WHERE id = ?").get(id))
		throw new Denied("Recipient opted out; calls suppressed.");
}

export async function assertRecipient(home: string, to: string): Promise<void> {
	await transaction(home, to, check);
}

export async function reserveRecipient(home: string, to: string): Promise<() => Promise<void>> {
	const reservation = randomUUID();
	await transaction(home, to, (db, id) => {
		check(db, id);
		const now = Date.now();
		db.prepare("DELETE FROM cooldown WHERE until_ms <= ?").run(now);
		if (db.prepare("SELECT 1 FROM cooldown WHERE id = ?").get(id))
			throw new Denied("Recipient cooldown: allow 60 seconds between calls.");
		db.prepare("INSERT INTO cooldown VALUES (?,?,?)").run(id, now + 60_000, reservation);
	});
	// Only release on definite pre-dispatch denial, never an ambiguous POST.
	return () =>
		transaction(home, to, (db, id) => {
			db.prepare("DELETE FROM cooldown WHERE id = ? AND reservation = ?").run(id, reservation);
		});
}

export async function suppressRecipient(home: string, to: string): Promise<void> {
	await transaction(home, to, (db, id) => {
		db.prepare("INSERT OR IGNORE INTO suppressed VALUES (?)").run(id);
	});
}
