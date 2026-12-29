import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { connectBland, disconnect, pairChat } from "../setup.ts";

const to = "+12025550101";
function fixture(t: TestContext, ...answers: string[]) {
	const home = mkdtempSync(join(tmpdir(), "relay-setup-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	const dir = join(home, ".config", "relay-calls");
	const file = join(dir, "config.json");
	const hidden: boolean[] = [];
	const ask = async (prompt: string, secret = false) => {
		assert.ok(!prompt.includes("fake-key"));
		hidden.push(secret);
		return answers.shift() ?? assert.fail("Unexpected question");
	};
	return { home, ask, file, dir, hidden };
}
it("offers a hidden key on browser 403 and verifies it without dialing", async (t) => {
	const f = fixture(t, "fake-key");
	const urls: string[] = [];
	const request: typeof fetch = async (url, init) => {
		urls.push(`${init?.method} ${url}`);
		return urls.length === 1 ? new Response("fake-key", { status: 403 }) : Response.json({ status: "active" });
	};
	assert.equal(await connectBland({ home: f.home, owner: to, request, display: () => assert.fail() }, f.ask), true);
	assert.deepEqual(f.hidden, [true]);
	assert.deepEqual(urls, ["POST https://api.bland.ai/v1/agent/onboarding/start", "GET https://api.bland.ai/v1/me"]);
	assert.equal(JSON.parse(readFileSync(f.file, "utf8")).apiKey, "fake-key");
});
it("cancels fallback on blank input; other errors never prompt or echo provider text", async (t) => {
	const f = fixture(t, "");
	const run = (status: number) =>
		connectBland(
			{
				home: f.home,
				owner: to,
				display: () => assert.fail(),
				request: async () => new Response("fake-key", { status }),
			},
			f.ask,
		);
	assert.equal(await run(403), false);
	await assert.rejects(
		run(500),
		/^Error: Bland login failed \(HTTP 500\)\. Retry later or use node setup.ts --key\.$/,
	);
	assert.deepEqual(f.hidden, [true]);
	assert.ok(!existsSync(f.file));
});
it("--check verifies only via GET /me without a TTY and redacts failed checks", (t) => {
	const f = fixture(t);
	mkdirSync(f.dir, { recursive: true });
	writeFileSync(
		f.file,
		JSON.stringify({
			provider: "bland",
			apiKey: "fake-key",
			profiles: { personal: { description: "test", allowed: [to] } },
		}),
	);
	for (const active of [true, false]) {
		const mock = `globalThis.fetch = async (url,init) => {
 if(url !== 'https://api.bland.ai/v1/me' || init.method !== 'GET') process.exit(42);
 if(!${active}) throw Error('fake-key');
 return Response.json({status:'active'});
 };`;
		const result = spawnSync(
			process.execPath,
			["--import", `data:text/javascript,${encodeURIComponent(mock)}`, "setup.ts", "--check"],
			{ env: { HOME: f.home }, encoding: "utf8" },
		);
		assert.equal(result.status, active ? 0 : 1);
		const output = result.stdout + result.stderr;
		assert.match(output, active ? /verified/i : /connectivity/i);
		assert.ok(!output.includes("fake-key") && !output.includes(to));
	}
});
it("pairing is optional, exclusive, private and fresh after disconnect; clears unused grants but retains history", async (t) => {
	const fingerprint = "a".repeat(64);
	const f = fixture(t, "", fingerprint, "pair", fingerprint, "pair", "cancel", "disconnect", fingerprint, "pair");
	mkdirSync(f.dir, { recursive: true, mode: 0o700 });
	const create = () => writeFileSync(f.file, JSON.stringify({ provider: "bland" }));
	create();
	const pairing = join(f.dir, "chat-approver");
	const pair = () => pairChat(f.dir, f.ask);
	assert.equal(await pair(), false);
	assert.ok(!existsSync(pairing));
	assert.ok(await pair());
	const read = () => JSON.parse(readFileSync(pairing, "utf8"));
	const first = read();
	assert.equal(first.fingerprint, fingerprint);
	assert.equal(statSync(pairing).mode & 0o777, 0o600);
	await assert.rejects(pair(), { code: "EEXIST" });
	const state = join(f.home, ".local", "state", "relay-calls");
	const grant = join(state, "approvals", "b".repeat(64));
	mkdirSync(join(state, "approvals"), { recursive: true, mode: 0o700 });
	writeFileSync(grant, "");
	writeFileSync(join(state, "history"), "retained");
	assert.equal(await disconnect(f.home, f.ask), false);
	assert.ok([pairing, grant, f.file].every(existsSync));
	assert.ok(await disconnect(f.home, f.ask));
	assert.ok(![pairing, grant, f.file].some(existsSync));
	assert.ok(existsSync(join(state, "history")));
	create();
	await pair();
	assert.notEqual(read().generation, first.generation);
});
it("check distinguishes missing, malformed and invalid local settings without disclosing data", (t) => {
	const f = fixture(t);
	mkdirSync(f.dir, { recursive: true });
	const valid = { provider: "bland", profiles: { personal: { allowed: [to], description: "fake-key" } } };
	for (const [code, raw] of Object.entries({
		missing: "",
		json: "fake-key",
		provider: "{}",
		profiles: '{"provider":"bland"}',
		limits: JSON.stringify({ ...valid, limits: { unknown: 2 } }),
		key: JSON.stringify(valid),
	})) {
		if (raw) writeFileSync(f.file, raw);
		const result = spawnSync(
			process.execPath,
			["--import", "data:text/javascript,globalThis.fetch=()=>process.exit(42)", "setup.ts", "--check"],
			{ env: { HOME: f.home }, encoding: "utf8" },
		);
		assert.equal(result.status, 1);
		assert.ok(result.stderr.includes(`config_${code}:`), result.stderr);
		assert.doesNotMatch(result.stderr, /fake-key|1202555/);
	}
});
