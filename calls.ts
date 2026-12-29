import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { bland } from "./bland.ts";
import { type Field, validateFields } from "./extract.ts";
import { type Approval, consumeApproval } from "./grants.ts";
import { type Limits, validateLimits } from "./limits.ts";

type Profile = {
	description: string;
	from?: string;
	allowed: string[];
	owner?: string;
	maxDurationMs?: number;
};
export type Config = {
	limits?: Limits;
	provider: "bland";
	apiKey?: string;
	profiles: Record<string, Profile>;
};

const phone = /^\+[1-9]\d{7,14}$/;
const matches = (value: unknown, pattern: RegExp): value is string => typeof value === "string" && pattern.test(value);
const record = (value: unknown): value is Record<string, unknown> =>
	value !== null && typeof value === "object" && !Array.isArray(value);
const setup = "Configure ~/.config/relay-calls/config.json on the worker. See relay.calls docs.";

function requireBland(c: Config) {
	if (c?.provider !== "bland")
		throw Error('Calling configuration must explicitly set provider to "bland". Run node setup.ts.');
}
function credentials(c: Config) {
	requireBland(c);
	const key = process.env.RELAY_BLAND_API_KEY ?? c.apiKey;
	if (!matches(key, /^[!-~]+$/)) throw Error("Connect Bland or set RELAY_BLAND_API_KEY on the worker.");
	return key;
}
function profiles(c: Config) {
	if (!record(c?.profiles) || !Object.keys(c.profiles).length) throw Error(setup);
	return c.profiles;
}
function profile(c: Config, name: string) {
	const all = c?.profiles;
	if (!matches(name, /^\P{Cc}{1,80}$/u) || !name.trim() || !record(all) || !Object.hasOwn(all, name))
		throw Error("Unknown or invalid calling profile.");
	const p = all[name];
	if (
		!record(p) ||
		typeof p.description !== "string" ||
		!p.description.trim() ||
		Object.hasOwn(p, "agentId") ||
		(p.from !== undefined && !matches(p.from, phone)) ||
		!Array.isArray(p.allowed) ||
		!p.allowed.length ||
		(p.owner !== undefined && !p.allowed.includes(p.owner)) ||
		!p.allowed.every((n) => matches(n, phone) && n !== p.from) ||
		(p.maxDurationMs !== undefined &&
			(!Number.isInteger(p.maxDurationMs) || p.maxDurationMs < 60000 || p.maxDurationMs > 7200000))
	)
		throw Error("Unknown or invalid calling profile. Check worker configuration.");
	return p;
}
export async function config(): Promise<Config & { apiKey: string }> {
	let c: Config;
	try {
		c = JSON.parse(await readFile(join(homedir(), ".config", "relay-calls", "config.json"), "utf8"));
	} catch {
		throw Error(setup);
	}
	requireBland(c);
	for (const name of Object.keys(profiles(c))) profile(c, name);
	validateLimits(c.limits);
	return { limits: c.limits, provider: c.provider, profiles: c.profiles, apiKey: credentials(c) };
}
export function client(c: Config, request = fetch, home = homedir(), chat?: (a: Approval) => Promise<boolean>) {
	requireBland(c);
	const service = () => bland(credentials(c), request, home);
	return {
		profiles: () =>
			Object.keys(profiles(c)).map((name) => {
				const { description, owner } = profile(c, name);
				return { name, description, canCallOwner: owner !== undefined };
			}),
		async history({ name, limit }: { name: string; limit?: number }) {
			const p = profile(c, name);
			return service().history({ name, allowed: p.allowed }, limit);
		},
		async recover({ name, requestId }: { name: string; requestId: string }) {
			const p = profile(c, name);
			return service().recover({ name, requestId, allowed: p.allowed });
		},
		async dispatch({
			name,
			to: destination,
			fields = [],
			task,
			requestId,
		}: {
			name: string;
			to: string;
			task: string;
			requestId: string;
			fields?: Field[];
		}) {
			const p = profile(c, name);
			const to = destination === "owner" ? p.owner : destination;
			if (!matches(to, phone) || to === p.from) throw Error("Destination not permitted");
			if (
				typeof task !== "string" ||
				!task.trim() ||
				task.length > 1500 ||
				/[{}]/.test(task) ||
				!matches(requestId, /^[-\w]{8,80}$/)
			)
				throw Error("Invalid task or requestId");
			const once = !p.allowed.includes(to);
			validateFields(fields);
			validateLimits(c.limits);
			if (once) {
				if (fields.length) throw Error("One-time approvals do not allow extraction fields.");
				const a = { name, to, task, requestId };
				try {
					await consumeApproval(home, a);
				} catch (error) {
					if (!chat || !(await chat(a))) throw error;
				}
			}
			return service().dispatch({
				name,
				to,
				task,
				requestId,
				from: p.from,
				maxDurationMs: p.maxDurationMs,
				once,
				fields,
				limits: c.limits,
			});
		},
		async cancel({ name, callId }: { name: string; callId: string }) {
			const p = profile(c, name);
			return service().cancel({ name, callId, allowed: p.allowed });
		},
		async status({ name, callId }: { name: string; callId: string }) {
			const p = profile(c, name);
			return service().status({ name, callId, allowed: p.allowed });
		},
	};
}
