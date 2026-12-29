import { chmodSync, lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { bland } from "./bland.ts";

const phone = /^\+[1-9]\d{7,14}$/;
const endpoint = "https://api.bland.ai/v1/agent/onboarding";
export class DeviceLoginError extends Error {
	readonly forbidden: boolean;
	constructor(status?: number) {
		super(status === undefined ? "Bland login expired. Start again." : `Bland login failed (HTTP ${status}).`);
		this.forbidden = status === 403;
	}
}
export interface LoginOptions {
	home?: string;
	owner: string;
	apiKey?: string;
	display: (url: string, code: string) => void;
	request?: typeof fetch;
	wait?: (ms: number) => Promise<void>;
}
function seconds(value: unknown): number {
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0)
		throw new Error("Invalid Bland login interval.");
	return value;
}
export async function login({
	home = homedir(),
	request = fetch,
	owner,
	apiKey: manual,
	display,
	wait = sleep,
}: LoginOptions): Promise<void> {
	if (!phone.test(owner)) throw new Error("Enter your own number in international format, e.g. +12025550101.");
	const dir = join(home, ".config", "relay-calls");
	const file = join(dir, "config.json");
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	const info = lstatSync(dir);
	if (!info.isDirectory() || (process.getuid && info.uid !== process.getuid()))
		throw new Error("Use a private configuration directory owned by your account.");
	if (lstatSync(file, { throwIfNoEntry: false })) throw new Error(`Not overwriting ${file}.`);
	chmodSync(dir, 0o700);
	async function save(apiKey: string, from?: string) {
		await bland(apiKey, request).verify();
		const personal = { owner, allowed: [owner], description: "Inquiries and notifications", from: from ?? undefined };
		const config = { provider: "bland", apiKey, profiles: { personal } };
		writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`, { flag: "wx", mode: 0o600 });
	}
	if (manual !== undefined) {
		if (!/^[!-~]+$/.test(manual)) throw Error("Invalid key");
		await save(manual);
		return;
	}
	async function post(path: string, body: Record<string, string>, timeout = 15000) {
		const response = await request(`${endpoint}/${path}`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
			redirect: "error",
			signal: AbortSignal.timeout(Math.min(timeout, 15000)),
		});
		if (response.status === 403) throw new DeviceLoginError(403);
		const result = await response.json().catch(() => null);
		if (path === "poll" && response.status === 429) {
			const retry = response.headers.get("retry-after");
			return { status: "pending", interval: retry ? Number(retry) : result?.errors?.[0]?.interval };
		}
		if (!response.ok) throw new DeviceLoginError(response.status);
		if (!result?.data) throw new Error("Invalid Bland response.");
		return result.data;
	}
	const start = await post("start", { client_name: "delegate-call" });
	const { device_code, user_code } = start;
	const url = start.verification_url_complete ?? start.verification_url;
	if (
		typeof device_code !== "string" ||
		!device_code ||
		typeof user_code !== "string" ||
		!/^[a-z0-9-]+$/i.test(user_code) ||
		typeof url !== "string" ||
		!/^https:\/\/app\.bland\.ai\/agent-setup(?:\?[\x21-\x7e]+)?$/.test(url)
	)
		throw new Error("Invalid Bland verification details.");
	let interval = seconds(start.interval);
	let remaining = Math.min(900, seconds(start.expires_in)) * 1000;
	const deadline = Date.now() + remaining;
	display(url, user_code);
	while (interval * 1000 < remaining) {
		await wait(interval * 1000);
		remaining = Math.min(remaining - interval * 1000, deadline - Date.now());
		if (remaining <= 0) break;
		const data = await post("poll", { device_code }, remaining);
		if (data.status === "expired") break;
		if (data.status === "pending") {
			interval = Math.max(interval, seconds(data.interval ?? interval));
			remaining = Math.min(remaining, deadline - Date.now());
			continue;
		}
		const { api_key: apiKey, phone_number: from } = data;
		if (
			data.status !== "approved" ||
			typeof apiKey !== "string" ||
			!/^[!-~]+$/.test(apiKey) ||
			(from != null && (typeof from !== "string" || !phone.test(from) || from === owner))
		)
			throw new Error("Invalid Bland approval.");
		await save(apiKey, from);
		return;
	}
	throw new DeviceLoginError();
}
