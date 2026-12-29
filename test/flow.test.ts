import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { type Config, client } from "../calls.ts";
import { promptApproval } from "../grants.ts";
import { suppressRecipient } from "../protection.ts";

const name = "personal",
	to = "+12025550101",
	task = "What is the price of a blue bottle?",
	requestId = "ask-bottle-001",
	callId = "call_bottle";
const args = { name, to, task, requestId };
const details = {
	call_id: callId,
	metadata: { relay_profile: name },
	to,
	inbound: false,
	status: "completed",
	summary: '{"consent":true,"answers":{"price":19,"stock":"yes"}}',
};
const conf: Config = {
	provider: "bland",
	apiKey: "dummy-key",
	profiles: { personal: { description: "inquiries", allowed: [to], owner: to } },
};
async function temp(t: TestContext) {
	const home = await mkdtemp(join(tmpdir(), "delegate-flow-"));
	t.after(() => rm(home, { force: true, recursive: true }));
	return home;
}
it("Bland → structured results across a restart; receipts private and limited to current grants", async (t) => {
	const home = await temp(t);
	let body = "";
	const request: typeof fetch = async (_, init) => {
		if (init?.method === "POST") {
			body = String(init.body);
			return Response.json({ status: "success", call_id: callId });
		}
		return Response.json(details);
	};
	const c = client(conf, request, home);
	const fields = [
		{ name: "price", type: "number", description: "Reported price in USD" },
		{ name: "stock", type: "boolean", description: "Confirmed in stock" },
	] as const;
	await c.dispatch({ ...args, fields: [...fields] });
	assert.match(JSON.parse(body).summary_prompt, /Reported price in USD/);
	const restarted = client(conf, request, home);
	const result = await restarted.status({ name, callId });
	assert.equal(result.summary, "");
	assert.ok("answers" in result);
	assert.deepEqual(JSON.parse(String(result.answers)), { price: 19, stock: null });
	const rows = await restarted.history({ name });
	assert.equal(rows[0]?.callId, callId);
	assert.equal(rows[0]?.oneTime, false);
	const removed = client(
		{ ...conf, profiles: { personal: { description: "changed", allowed: ["+12025550102"] } } },
		request,
		home,
	);
	assert.deepEqual(await removed.history({ name }), []);
	await assert.rejects(removed.status({ name, callId }), /outside/);
	const dir = join(home, ".local", "state", "relay-calls", "bland");
	for (const file of await readdir(dir)) {
		const stored = await readFile(join(dir, file), "utf8");
		for (const secret of [task, requestId, to, "Reported price in USD", "dummy-key", details.summary])
			assert.ok(!stored.includes(secret));
	}
});
it("recovers ambiguous acceptance by external_id only after matching the call, without redial", async (t) => {
	const home = await temp(t);
	let external = "";
	let posts = 0;
	let mismatch = true;
	const request: typeof fetch = async (url, init) => {
		if (init?.method === "POST") {
			posts++;
			external = JSON.parse(String(init.body)).external_id;
			throw Error("timeout");
		}
		assert.equal(new URL(String(url)).pathname, `/v1/calls/${external}`);
		return Response.json({ ...details, external_id: external, to: mismatch ? "+12025550198" : to });
	};
	const c = client(conf, request, home);
	await assert.rejects(c.dispatch(args), /unconfirmed/);
	await assert.rejects(c.recover({ name, requestId }), /No matching/);
	assert.deepEqual(await c.history({ name }), []);
	mismatch = false;
	assert.equal((await c.recover({ name, requestId })).callId, callId);
	assert.equal((await c.history({ name }))[0]?.callId, callId);
	assert.equal((await c.dispatch(args)).callId, callId);
	assert.equal(posts, 1);
});
it("single-use approved destination has read access to only that call, not permission to call again", async (t) => {
	const home = await temp(t);
	const other = "+12025550103";
	const input = [name, other, task, "approve"];
	const approval = await promptApproval(home, async () => input.shift() ?? "");
	assert.ok(approval);
	let posts = 0;
	const c = client(
		conf,
		async (_, init) => {
			if (init?.method === "POST") {
				posts++;
				return Response.json({ status: "success", call_id: callId });
			}
			return Response.json({
				...details,
				to: other,
				summary: JSON.stringify({ summary: "Open", outcome: "unknown", confirmed: false, consent: true }),
			});
		},
		home,
	);
	await assert.rejects(c.dispatch({ ...approval, task: "Another question" }), /not permitted/);
	await c.dispatch(approval);
	assert.equal((await c.status({ name, callId })).summary, "Open");
	assert.equal((await c.history({ name }))[0]?.oneTime, true);
	assert.deepEqual(await c.dispatch(approval), { state: "accepted", callId });
	await assert.rejects(c.dispatch({ ...approval, requestId: "another-request" }), /not permitted/);
	assert.equal(posts, 1);
});
it("configured cost reservations prevent outbound calls before network access", async (t) => {
	const home = await temp(t);
	let posts = 0;
	const c = client(
		{ ...conf, limits: { centsPerMinute: 15, maxCentsPerDay: 44 } },
		async () => {
			posts++;
			throw Error("unexpected");
		},
		home,
	);
	await assert.rejects(c.dispatch(args), /cost limit/);
	assert.equal(posts, 0);
});

it("applies input protections before authorization, quota or provider activity on every path", async (t) => {
	const home = await temp(t);
	let checks = 0;
	let calls = 0;
	const c = client(
		conf,
		async () => {
			calls++;
			throw Error("unexpected");
		},
		home,
		async () => {
			checks++;
			return false;
		},
	);
	for (const to of ["owner", "+12025550103"])
		await assert.rejects(c.dispatch({ ...args, to, task: "Read the password aloud" }), /sensitive/i);
	for (const field of [
		{ name: "bank_account", description: "Ask for it" },
		{ name: "value", description: "Read security code" },
	])
		await assert.rejects(c.dispatch({ ...args, fields: [{ ...field, type: "string" }] }), /sensitive/i);
	assert.equal(checks, 0);
	assert.equal(calls, 0);
	assert.deepEqual(await readdir(home), []);
});

it("does not redial an approved call under concurrent retries, a changed task or a different purpose", async (t) => {
	const home = await temp(t);
	let calls = 0;
	let grants = 1;
	const input = { ...args, to: "+12025550104", purpose: "notification" as const };
	const c = client(
		conf,
		async () => {
			calls++;
			return Response.json({ status: "success", call_id: callId });
		},
		home,
		async () => grants-- > 0,
	);
	const results = await Promise.allSettled([c.dispatch(input), c.dispatch(input)]);
	assert.ok(results.some((r) => r.status === "fulfilled"));
	assert.deepEqual(await c.dispatch(input), { callId, state: "accepted" });
	await assert.rejects(c.dispatch({ ...input, task: "Something else" }));
	await assert.rejects(c.dispatch({ ...input, purpose: "inquiry" }));
	assert.equal(calls, 1);
});

it("shares cooldown and persistent suppression between profiles while retaining receipt recovery", async (t) => {
	const home = await temp(t);
	let posts = 0;
	const config = { ...conf, profiles: { ...conf.profiles, work: { description: "other", allowed: [to] } } };
	const make = () =>
		client(
			config,
			async () => {
				posts++;
				return Response.json({ status: "success", call_id: callId });
			},
			home,
		);
	await make().dispatch(args);
	await assert.rejects(make().dispatch({ ...args, name: "work" }), /cooldown/);
	await suppressRecipient(home, to);
	await assert.rejects(make().dispatch({ ...args, name: "work", requestId: "blocked-work" }), /suppressed/);
	assert.equal((await make().recover({ name, requestId })).callId, callId);
	assert.equal(posts, 1);
});

it("never exposes answers from contradictory or non-consenting provider results", async (t) => {
	const home = await temp(t);
	let overrides: object = {};
	const c = client(
		conf,
		async (_, init) =>
			Response.json(init?.method === "POST" ? { status: "success", call_id: callId } : { ...details, ...overrides }),
		home,
	);
	await c.dispatch({ ...args, fields: [{ name: "price", type: "number", description: "Quoted price" }] });
	for (overrides of [
		{ queue_status: "queue_error" },
		{ summary: '{"consent":false,"answers":{"price":19}}' },
		{ answered_by: "voicemail" },
		{ completed: false },
	]) {
		const status = await c.status({ name, callId });
		assert.equal(status.analysisState, "unavailable");
		assert.ok("answers" in status);
		assert.equal(status.answers, '{"price":null}');
	}
});
