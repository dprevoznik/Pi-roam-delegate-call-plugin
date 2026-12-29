// A receipt is a capability for a single accepted call, never permission for another call.
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Field } from "./extract.ts";

export const hash = (...parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
export const validId = (value: unknown): value is string => typeof value === "string" && /^[\w-]{1,128}$/.test(value);
export const outside = "Call outside configured profile";
export type Scope = { name: string; allowed: string[] };
type Entry = {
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
	const request = (key: string) => join(dir, `request-${key}`);
	const receipt = (id: string) => join(dir, `call-${hash(id)}`);
	async function read(file: string) {
		return readFile(file, "utf8").catch(() => "");
	}
	async function replace(file: string, data: string) {
		const tmp = `${file}.${randomUUID()}`;
		await writeFile(tmp, data, { mode: 0o600, flag: "wx", flush: true });
		await rename(tmp, file);
	}
	function parse(data: string): Entry | undefined {
		try {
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
	return {
		async reserve(key: string, fingerprint: string) {
			await mkdir(dir, { recursive: true, mode: 0o700 });
			try {
				await writeFile(request(key), "", { flag: "wx", mode: 0o600, flush: true });
				return;
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw Error("Could not reserve Bland request.");
				const raw = await read(request(key));
				const entry = parse(raw);
				if (entry?.fingerprint === fingerprint && validId(entry.callId)) return entry.callId;
				const [id, saved] = raw.split(":");
				if (saved === fingerprint && validId(id)) return id;
				throw Error(
					"Bland requestId already reserved. Use recover with this requestId. Never redial automatically.",
				);
			}
		},
		release: (key: string) => unlink(request(key)),
		async pending(key: string, fingerprint: string, name: string, to: string, once: boolean, fields: Field[]) {
			const record: Entry = {
				key,
				fingerprint,
				profile: hash(name),
				destination: hash(name, to),
				once,
				created: new Date().toISOString(),
				fields: fields.map(({ name, type }) => ({ name, type, description: "" })),
			};
			await replace(request(key), JSON.stringify(record));
			return record;
		},
		async find(key: string, scope: Scope) {
			const entry = parse(await read(request(key)));
			if (!entry || entry.key !== key || !permitted(entry, scope)) throw Error(outside);
			return entry;
		},
		async complete(entry: Entry, callId: string) {
			const data = JSON.stringify({ ...entry, callId });
			await replace(receipt(callId), data);
			await replace(request(entry.key), data);
		},
		async get(input: Scope & { callId: string }) {
			const { name, allowed, callId } = input;
			if (!validId(callId)) throw Error("Invalid call ID");
			const raw = await read(receipt(callId));
			const entry = parse(raw);
			if (entry && entry.callId === callId && permitted(entry, input))
				return { fields: entry.fields, matches: (to: unknown) => hash(name, to) === entry.destination };
			// Old call receipts are just hashes bound to profile, call and number.
			if (!allowed.some((to) => hash(name, callId, to) === raw)) throw Error(outside);
			return { fields: [], matches: (to: unknown) => hash(name, callId, to) === raw };
		},
		async history(scope: Scope, limit = 10) {
			if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw Error("Use a limit of 1 to 50");
			const files = await readdir(dir).catch((e) => {
				if (e.code === "ENOENT") return [];
				throw Error("Could not read call history");
			});
			const rows: { callId: string; created: string; oneTime: boolean }[] = [];
			for (const file of files) {
				if (!/^call-[0-9a-f]{64}$/.test(file)) continue;
				const entry = parse(await read(join(dir, file)));
				if (!entry || !validId(entry.callId) || file !== `call-${hash(entry.callId)}` || !permitted(entry, scope))
					continue;
				rows.push({ callId: entry.callId, created: entry.created, oneTime: entry.once });
			}
			return rows.sort((a, b) => b.created.localeCompare(a.created)).slice(0, limit);
		},
	};
}
