import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { bland, DispatchUncertain, dispatchFingerprint } from "../bland.ts";
import { hash } from "../history.ts";

const to = "+12025550101",
	from = "+12025550102",
	callId = "00000000-0000-4000-8000-000000000001";
const args = { name: "home", task: "Ask for hours", requestId: "test-001", to };
const lookup = { name: "home", callId, allowed: [to] };
const queued = { status: "success", call_id: callId };
async function temp(t: TestContext) {
	const home = await mkdtemp(join(tmpdir(), "bland-"));
	t.after(() => rm(home, { recursive: true, force: true }));
	return home;
}
it("checks only account status without placing a call or exposing errors", async () => {
	const c = bland("secret", async (url, init) => {
		assert.equal(String(url), "https://api.bland.ai/v1/me");
		assert.equal(init?.method, "GET");
		assert.equal(init?.redirect, "error");
		assert.equal(new Headers(init?.headers).get("authorization"), "Bearer secret");
		return Response.json({ status: "active" });
	});
	assert.equal(await c.verify(), undefined);
	await assert.rejects(
		bland("secret", async () => {
			throw Error("secret");
		}).verify(),
		/^Error: Bland request failed/,
	);
});
it("reserves across clients and retries, with no recording, callback or voicemail message", async (t) => {
	const home = await temp(t);
	const sent: string[] = [];
	const request: typeof fetch = async (url, init) => {
		sent.push(String(init?.body));
		assert.equal(String(url), "https://api.bland.ai/v1/calls");
		assert.equal(init?.method, "POST");
		return Response.json(queued);
	};
	const run = () => bland("fake", request, home).dispatch({ ...args, from, maxDurationMs: 125000 });
	await Promise.allSettled([run(), run()]);
	assert.deepEqual(await run(), { callId, state: "queued" });
	await assert.rejects(bland("fake", request, home).dispatch({ ...args, task: "Other" }), /reserved/);
	assert.equal(sent.length, 1);
	const body = JSON.parse(sent[0]);
	assert.equal(body.phone_number, to);
	assert.equal(body.from, from);
	assert.equal(body.record, false);
	assert.equal(body.max_duration, 2);
	assert.equal(body.metadata.relay_profile, "home");
	assert.deepEqual(body.voicemail, { action: "hangup" });
	assert.equal(body.retry, undefined);
	assert.match(body.first_sentence, /AI assistant.*OK to continue/);
	assert.match(body.task, /permission/);
	assert.match(body.task, /Ask for hours/);
});
it("never redials after ambiguous failure", async (t) => {
	let count = 0;
	const c = bland(
		"fake",
		async () => {
			count++;
			throw Error("private");
		},
		await temp(t),
	);
	await assert.rejects(c.dispatch(args), DispatchUncertain);
	await assert.rejects(c.dispatch(args), /reserved/);
	assert.equal(count, 1);
});
it("requires local and provider ownership for status and stop; limits output", async (t) => {
	const info = {
		to,
		call_id: callId,
		metadata: { relay_profile: "home" },
		inbound: false,
		status: "completed",
		answered_by: "human",
		summary: JSON.stringify({ summary: "Open", outcome: "unknown", confirmed: false, consent: true }),
		transcripts: ["private"],
	};
	let overrides: object = {};
	const paths: string[] = [];
	const c = bland(
		"fake",
		async (url, init) => {
			const path = new URL(String(url)).pathname;
			paths.push(`${init?.method} ${path}`);
			return Response.json(
				path === "/v1/calls" ? queued : path.endsWith("/stop") ? { status: "success" } : { ...info, ...overrides },
			);
		},
		await temp(t),
	);
	await assert.rejects(c.cancel(lookup), /outside/);
	await c.dispatch(args);
	await assert.rejects(c.status({ ...lookup, allowed: [from] }), /outside/);
	await assert.rejects(c.cancel({ ...lookup, name: "other" }), /outside/);
	await assert.rejects(c.cancel({ ...lookup, callId: "../me" }), /Invalid/);
	assert.deepEqual(paths, ["POST /v1/calls"]);
	for (overrides of [{ to: from }, { metadata: {} }, { inbound: true }, { call_id: "other" }]) {
		await assert.rejects(c.cancel(lookup), /outside/);
	}
	assert.ok(!paths.some((path) => path.endsWith("/stop")));
	overrides = {};
	assert.deepEqual(await c.status(lookup), {
		state: "completed",
		reason: "",
		answeredBy: "human",
		analysisState: "ready",
		summary: "Open",
		outcome: "unknown",
	});
	overrides = { status: "unknown", queue_status: "started" };
	assert.deepEqual(await c.cancel(lookup), { state: "stopped" });
	assert.deepEqual(paths.slice(-2), [`GET /v1/calls/${callId}`, `POST /v1/calls/${callId}/stop`]);
});

it("keeps legacy fingerprints and binds purpose to the request", () => {
	const fields = [{ name: "open", type: "boolean" as const, description: "Open?" }];
	assert.equal(dispatchFingerprint(args), hash(to, args.task, undefined, 180000));
	assert.equal(dispatchFingerprint({ ...args, fields }), hash(to, args.task, undefined, 180000, fields));
	assert.notEqual(
		dispatchFingerprint({ ...args, fields, purpose: "notification" }),
		dispatchFingerprint({ ...args, fields, purpose: "inquiry" }),
	);
});

it("discloses transcription, limits the purpose and releases preflight denials", async (t) => {
	const requests: string[] = [];
	const c = bland(
		"fake",
		async (_, init) => {
			requests.push(String(init?.body));
			return Response.json(queued);
		},
		await temp(t),
	);
	const input = { ...args, purpose: "notification" as const, task: "Tell the recipient the event has ended" };
	await assert.rejects(c.dispatch({ ...input, limits: { maxMinutesPerDay: 1 } }), /limit/);
	await c.dispatch(input);
	await assert.rejects(c.dispatch({ ...input, purpose: "inquiry" }), /reserved/);
	const second = { ...input, requestId: "second" };
	await assert.rejects(c.dispatch(second), /cooldown/);
	await assert.rejects(c.dispatch(second), /cooldown/);
	assert.equal(requests.length, 1);
	const body = JSON.parse(requests[0]);
	assert.match(body.first_sentence, /AI assistant.*message.*transcribed.*OK to continue/);
	assert.match(body.task, /confirm the intended recipient.*acknowledgment/);
	assert.match(body.task, /Laughter.*After clear permission.*only if welcome/);
	assert.match(body.summary_prompt, /reported_success/);
});

it("requires consistent structured evidence, not hangup, prose or queue completion", async (t) => {
	const success = { summary: "Open today", consent: true, confirmed: true, outcome: "reported_success" };
	let overrides: object = {};
	const c = bland(
		"fake",
		async (_, init) =>
			Response.json(
				init?.method === "POST"
					? queued
					: {
							to,
							call_id: callId,
							metadata: { relay_profile: "home" },
							inbound: false,
							status: "completed",
							answered_by: "human",
							summary: JSON.stringify(success),
							...overrides,
						},
			),
		await temp(t),
	);
	await c.dispatch(args);
	const read = (values: object) => {
		overrides = values;
		return c.status(lookup);
	};
	assert.equal((await read({})).outcome, "reported_success");
	for (const outcome of ["declined", "reported_incomplete"]) {
		assert.equal(
			(await read({ summary: JSON.stringify({ ...success, outcome, confirmed: false }) })).outcome,
			outcome,
		);
	}
	for (const values of [
		{ summary: "reported_success" },
		{ answered_by: "unknown" },
		{ completed: false },
		{ status: "started" },
		{ queue_status: "complete_error" },
		{ summary: JSON.stringify({ ...success, consent: false }) },
	])
		assert.equal((await read(values)).outcome, "unknown");
	for (const values of [
		{ status: "busy" },
		{ answered_by: "voicemail" },
		{ answered_by: "no-answer" },
		{ status: "unknown", queue_status: "queue_error" },
	]) {
		const result = await read(values);
		assert.equal(result.outcome, "reported_failure");
		assert.equal(result.analysisState, "unavailable");
		assert.equal(result.summary, "");
	}
	assert.equal((await read({ status: "unknown", queue_status: "started", completed: true })).state, "completed");
	assert.equal((await read({ status: "unknown", queue_status: "complete", completed: false })).state, "unknown");
	assert.equal(
		(await read({ summary: JSON.stringify({ ...success, summary: "Email test@example.com" }) })).summary,
		"[redacted]",
	);
	for (const overrides of [
		{ summary: "Email test@example.com" },
		{ queue_status: "queue_error" },
		{ completed: false },
		{ summary: JSON.stringify({ ...success, outcome: "declined", confirmed: false, consent: false }) },
	])
		assert.equal((await read(overrides)).summary, "");
});
