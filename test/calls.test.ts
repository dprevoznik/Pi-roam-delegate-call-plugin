import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { client, config as loadConfig } from "../calls.ts";

const to = "+12025550101",
	from = "+12025550100";
const config = {
	provider: "bland" as const,
	apiKey: "fake",
	profiles: { home: { allowed: [to], from, description: "Test" } },
};
const args = { name: "home", to, requestId: "test-001", task: "Ask for hours" };
it("blocks unknown profiles and numbers before making requests", async () => {
	let sent = false;
	const c = client(config, async () => {
		sent = true;
		throw Error();
	});
	await assert.rejects(c.dispatch({ ...args, to: from }));
	await assert.rejects(c.dispatch({ ...args, name: "other" }));
	await assert.rejects(c.dispatch({ ...args, to: "owner" }), /not permitted/);
	await assert.rejects(c.dispatch({ ...args, task: "{{task}}" }), /Invalid task/);
	await assert.rejects(c.dispatch({ ...args, requestId: "short" }), /requestId/);
	assert.equal(sent, false);
	assert.deepEqual(c.profiles(), [{ name: "home", description: "Test", canCallOwner: false }]);
});
it("loads file or environment credentials without exposing them in errors", async (t) => {
	const oldEnv = {
		HOME: process.env.HOME,
		USERPROFILE: process.env.USERPROFILE,
		RELAY_BLAND_API_KEY: process.env.RELAY_BLAND_API_KEY,
	};
	const home = await mkdtemp(join(tmpdir(), "relay-calls-"));
	t.after(async () => {
		for (const [key, value] of Object.entries(oldEnv)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		await rm(home, { recursive: true, force: true });
	});
	process.env.HOME = home;
	process.env.USERPROFILE = home;
	delete process.env.RELAY_BLAND_API_KEY;
	const dir = join(home, ".config", "relay-calls");
	await mkdir(dir, { recursive: true });
	const file = join(dir, "config.json");
	await writeFile(file, '{"apiKey":"private"');
	await assert.rejects(loadConfig(), /^Error: Configure ~\/\.config/);
	for (const provider of [undefined, null, "other"]) {
		await writeFile(file, JSON.stringify({ ...config, provider }));
		await assert.rejects(loadConfig(), /provider/);
	}
	await writeFile(file, JSON.stringify(config));
	assert.equal((await loadConfig()).apiKey, "fake");
	process.env.RELAY_BLAND_API_KEY = "env-fake";
	assert.equal((await loadConfig()).apiKey, "env-fake");
	await writeFile(file, JSON.stringify({ provider: "bland", profiles: config.profiles }));
	assert.equal((await loadConfig()).apiKey, "env-fake");
	delete process.env.RELAY_BLAND_API_KEY;
	await assert.rejects(loadConfig(), /RELAY_BLAND_API_KEY/);
});
it("rejects malformed profiles before dispatch", async () => {
	for (const invalid of [
		{ description: " " },
		{ agentId: "obsolete" },
		{ allowed: [] },
		{ allowed: [from] },
		{ allowed: [[to]] },
		{ from: [from] },
		{ owner: "+12025550102" },
		...[59999, 7200001, null, 60000.5, "60000"].map((maxDurationMs) => ({ maxDurationMs })),
	]) {
		const c = client(
			{ ...config, profiles: { home: { ...config.profiles.home, ...invalid } as typeof config.profiles.home } },
			async () => {
				throw Error("unexpected");
			},
		);
		await assert.rejects(c.dispatch(args), /invalid calling profile/);
	}
});
it("keeps owner private and sends the approved destination and duration once per request", async (t) => {
	const home = await mkdtemp(join(tmpdir(), "relay-calls-"));
	t.after(() => rm(home, { recursive: true, force: true }));
	const bodies: unknown[] = [];
	const c = client(
		{ ...config, profiles: { home: { ...config.profiles.home, owner: to, maxDurationMs: 120000 } } },
		async (_, init) => {
			const { phone_number, max_duration } = JSON.parse(String(init?.body));
			bodies.push({ phone_number, max_duration });
			return Response.json({ status: "success", call_id: "call_demo" });
		},
		home,
	);
	assert.deepEqual(c.profiles(), [{ name: "home", description: "Test", canCallOwner: true }]);
	for (let i = 0; i < 2; i++) assert.equal((await c.dispatch({ ...args, to: "owner" })).callId, "call_demo");
	assert.deepEqual(bodies, [{ phone_number: to, max_duration: 2 }]);
});
