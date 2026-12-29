// A receipt is a capability for a single accepted call, never permission for another call.
import { createHash, randomUUID } from "node:crypto";
import {
	closeSync,
	fsyncSync,
	mkdirSync,
	openSync,
	readdirSync,
	readFileSync,
	renameSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import type { Field } from "./extract.ts";

export const hash = (...parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
export const validId = (value: unknown): value is string => typeof value === "string" && /^[\w-]{1,128}$/.test(value);
export const outside = "Call outside configured profile";
export type Scope = { name: string; allowed: string[] };
type Entry = {
	reservation?: string;
	analysisVersion?: 1;
	profile: string;
	destination: string;
	once: boolean;
	created: string;
	fields: Field[];
	fingerprint: string;
	key: string;
	callId?: string;
};
export function permitted(entry: Entry, { name, allowed }: Scope) {
	return (
		entry.profile === hash(name) && (entry.once === true || allowed.some((n) => entry.destination === hash(name, n)))
	);
}
export function journal(home: string) {
	const dir = join(home, ".local", "state", "relay-calls", "bland");
	const request = (key: string) => {
		if (!/^[a-f0-9]{64}$/.test(key)) throw Error(outside);
		return join(dir, `request-${key}`);
	};
	const receipt = (id: string) => join(dir, `call-${hash(id)}`);
	const intent = join(dir, "committing");
	const conflict = "Bland receipt conflict. Do not redial; check provider history.";
	function read(file: string) {
		try {
			return readFileSync(file, "utf8");
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
			throw Error("Could not read call history");
		}
	}
	// Serialize file compare-and-set across processes. SQLite releases the lock even
	// on abrupt exit. Never await or perform provider I/O inside the lock.
	function locked<T>(work: () => T): T {
		mkdirSync(dir, { recursive: true, mode: 0o700 });
		const db = new DatabaseSync(join(dir, "journal.lock.sqlite"), { timeout: 2000 });
		try {
			db.exec("BEGIN IMMEDIATE");
			const unfinished = read(intent);
			if (unfinished !== undefined) {
				const entry = parse(unfinished);
				if (!entry) throw Error(conflict);
				publish(entry);
			}
			return work();
		} finally {
			db.close();
		}
	}
	function replace(file: string, entry: Entry) {
		const tmp = `${file}.${randomUUID()}`;
		writeFileSync(tmp, JSON.stringify(entry), { mode: 0o600, flag: "wx", flush: true });
		renameSync(tmp, file);
		if (process.platform !== "win32") {
			const fd = openSync(dir, "r");
			try {
				fsyncSync(fd);
			} finally {
				closeSync(fd);
			}
		}
	}
	function parse(data: string | undefined): Entry | undefined {
		try {
			if (!data) return;
			const r = JSON.parse(data);
			if (
				r &&
				Array.isArray(r.fields) &&
				typeof r.created === "string" &&
				typeof r.key === "string" &&
				/^[a-f0-9]{64}$/.test(r.key)
			)
				return r;
		} catch {
			/*v0.3 or interrupted write*/
		}
		return undefined;
	}

	function* receipts() {
		let files: string[];
		try {
			files = readdirSync(dir);
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
			throw Error("Could not read call history");
		}
		for (const file of files) {
			if (!/^call-[0-9a-f]{64}$/.test(file)) continue;
			const entry = parse(read(join(dir, file)));
			if (entry && validId(entry.callId) && file === `call-${hash(entry.callId)}`)
				yield { ...entry, callId: entry.callId };
		}
	}
	// The writer lock allows one durable completion intent at a time. Replay
	// either missing half before any later writer can claim the key or call ID.
	function publish(entry: Entry) {
		const { callId, ...pending } = entry;
		if (!validId(callId)) throw Error(conflict);
		const current = parse(read(request(entry.key)));
		const proof = read(receipt(callId));
		if (!isDeepStrictEqual(current, pending) && !isDeepStrictEqual(current, entry)) throw Error(conflict);
		if (proof === undefined) replace(receipt(callId), entry);
		else if (!isDeepStrictEqual(parse(proof), entry)) throw Error(conflict);
		if (!current?.callId) replace(request(entry.key), entry);
		unlinkSync(intent);
	}
	function reconcile(entry: Entry) {
		if (entry.callId !== undefined) {
			if (!validId(entry.callId) || !isDeepStrictEqual(entry, parse(read(receipt(entry.callId)))))
				throw Error(conflict);
			return entry;
		}
		// Pre-intent journals published the receipt first. Only legacy pending
		// requests need to search for a receipt left by an interrupted completion.
		if (entry.reservation) return entry;
		let prior: Entry | undefined;
		for (const saved of receipts()) {
			if (saved.key !== entry.key) continue;
			if (prior || !isDeepStrictEqual(saved, { ...entry, callId: saved.callId })) throw Error(conflict);
			prior = saved;
		}
		if (prior) replace(request(entry.key), prior);
		return prior ?? entry;
	}
	function lookup(key: string, fingerprint: string, scope: Scope) {
		const raw = read(request(key));
		const entry = parse(raw);
		if (
			entry?.key === key &&
			entry.fingerprint === fingerprint &&
			validId(entry.callId) &&
			permitted(entry, scope) &&
			isDeepStrictEqual(entry, parse(read(receipt(entry.callId))))
		)
			return entry.callId;
		if (raw && !entry) {
			const [id, saved] = raw.split(":");
			if (saved === fingerprint && validId(id)) {
				const proof = read(receipt(id));
				if (scope.allowed.some((to) => hash(scope.name, id, to) === proof)) return id;
			}
		}
		return undefined;
	}
	return {
		async lookup(key: string, fingerprint: string, scope: Scope) {
			return lookup(key, fingerprint, scope);
		},
		async reserve(key: string, fingerprint: string, name: string, to: string, once: boolean, fields: Field[]) {
			return locked(() => {
				if (read(request(key)) !== undefined) {
					const prior = lookup(key, fingerprint, { name, allowed: [to] });
					if (prior) return prior;
					throw Error(
						"Bland requestId already reserved. Use recover with this requestId. Never redial automatically.",
					);
				}
				const record: Entry = {
					reservation: randomUUID(),
					analysisVersion: 1,
					key,
					fingerprint,
					profile: hash(name),
					destination: hash(name, to),
					once,
					created: new Date().toISOString(),
					fields: fields.map(({ name, type }) => ({ name, type, description: "" })),
				};
				replace(request(key), record);
				return record;
			});
		},
		async release(entry: Entry) {
			locked(() => {
				const current = parse(read(request(entry.key)));
				if (
					!entry.reservation ||
					entry.callId !== undefined ||
					!current ||
					!isDeepStrictEqual(entry, reconcile(current))
				)
					throw Error(conflict);
				unlinkSync(request(entry.key));
			});
		},
		async find(key: string, scope: Scope) {
			return locked(() => {
				const entry = parse(read(request(key)));
				if (!entry || entry.key !== key || !permitted(entry, scope)) throw Error(outside);
				return reconcile(entry);
			});
		},
		async complete(entry: Entry, callId: string) {
			locked(() => {
				if (!validId(callId)) throw Error(conflict);
				const current = parse(read(request(entry.key)));
				if (!current) throw Error(conflict);
				const saved = reconcile(current);
				const completed = { ...entry, callId };
				if (saved.callId) {
					if (!isDeepStrictEqual(saved, completed)) throw Error(conflict);
					return;
				}
				if (!isDeepStrictEqual(saved, entry) || read(receipt(callId)) !== undefined) throw Error(conflict);
				replace(intent, completed);
				publish(completed);
			});
		},
		async get(input: Scope & { callId: string }) {
			const { name, allowed, callId } = input;
			if (!validId(callId)) throw Error("Invalid call ID");
			const raw = read(receipt(callId));
			const entry = parse(raw);
			if (entry && entry.callId === callId && permitted(entry, input))
				return {
					modern: entry.analysisVersion === 1,
					fields: entry.fields,
					matches: (to: unknown) => hash(name, to) === entry.destination,
				};
			// Old call receipts are just hashes bound to profile, call and number.
			if (!allowed.some((to) => hash(name, callId, to) === raw)) throw Error(outside);
			return { modern: false, fields: [], matches: (to: unknown) => hash(name, callId, to) === raw };
		},
		async history(scope: Scope, limit = 10) {
			if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw Error("Use a limit of 1 to 50");
			const rows: { callId: string; created: string; oneTime: boolean }[] = [];
			for (const entry of receipts()) {
				if (!permitted(entry, scope)) continue;
				rows.push({ callId: entry.callId, created: entry.created, oneTime: entry.once });
			}
			return rows.sort((a, b) => b.created.localeCompare(a.created)).slice(0, limit);
		},
	};
}
