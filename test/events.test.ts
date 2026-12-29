import assert from "node:assert/strict";
import { it } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { BACKGROUND_CONTEXT, withCancel } from "@earendil-works/pi-roam/v1";
import type { ConversationId } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { watchers } from "../events.ts";

const api = { conversationId: 27 as ConversationId };
const call = { name: "private-profile", callId: "call_123" };
function harness() {
	const inputs: Parameters<OpenHarness["submit"]>[] = [];
	return {
		inputs,
		closing: false,
		submit: async (...args: Parameters<OpenHarness["submit"]>) => {
			inputs.push(args);
			return 1 as Awaited<ReturnType<OpenHarness["submit"]>>;
		},
	};
}
const tick = async () => {};
it("schedules once, waits for late analysis, and submits a safe follow-up only to the dispatching conversation", async () => {
	const h = harness();
	let polls = 0;
	const notify = watchers(
		BACKGROUND_CONTEXT,
		() => h,
		async (input) => {
			assert.deepEqual(input, call);
			polls++;
			if (polls === 1) throw Error("private-error");
			return { state: polls === 2 ? "in-progress" : "completed", summary: polls === 4 ? "private-summary" : "" };
		},
		tick,
	);
	assert.equal(notify(api, call), true);
	assert.equal(notify(api, call), true);
	assert.equal(polls, 0);
	await settle();
	assert.equal(polls, 4);
	assert.equal(h.inputs.length, 1);
	const [key, input] = h.inputs[0] ?? [];
	assert.equal(key, "27");
	assert.equal(input?.whenBusy, "followUp");
	assert.deepEqual(input?.author, { kind: "plugin", plugin: "relay.calls", name: "delegate-call" });
	assert.match(input?.text ?? "", /call_123.*call ended/);
	assert.doesNotMatch(JSON.stringify(input), /private-/);
});
it("bounds retries and polling, never reports a timeout as completion", async () => {
	for (const fail of [true, false]) {
		const h = harness();
		let reads = 0;
		const notify = watchers(
			BACKGROUND_CONTEXT,
			() => h,
			async () => {
				reads++;
				if (fail) throw Error("offline");
				return { state: "queued", summary: "" };
			},
			tick,
		);
		notify(api, call);
		await settle();
		assert.equal(reads, fail ? 3 : 40);
		assert.equal(h.inputs.length, 1);
		assert.match(h.inputs[0]?.[1].text ?? "", /without confirming/);
	}
});
it("limits concurrent watches and cancels real pending sleeps on worker shutdown", async () => {
	const h = harness();
	const { context, cancel } = withCancel(BACKGROUND_CONTEXT);
	let reads = 0;
	const notify = watchers(
		context,
		() => h,
		async () => {
			reads++;
			return { state: "ended", summary: "" };
		},
	);
	for (let n = 0; n < 8; n++) assert.equal(notify(api, { ...call, callId: `call_${n}` }), true);
	assert.equal(notify(api, call), false);
	cancel();
	await settle();
	assert.equal(notify(api, call), false);
	assert.equal(reads, 0);
	assert.equal(h.inputs.length, 0);
});
it("does not deliver to a closed or replaced harness", async () => {
	const h = harness();
	let open: ReturnType<typeof harness> | undefined;
	const notify = watchers(
		BACKGROUND_CONTEXT,
		() => open,
		async () => {
			open = harness();
			return { state: "ended", summary: "ready" };
		},
		tick,
	);
	assert.equal(notify(api, call), false);
	open = h;
	h.closing = true;
	assert.equal(notify(api, call), false);
	h.closing = false;
	assert.equal(notify(api, call), true);
	await settle();
	assert.equal(h.inputs.length, 0);
	assert.equal(open.inputs.length, 0);
});

it("handles terminal queue states and stops promptly when structured analysis arrives", async () => {
	for (const state of ["complete", "pre_queue_error", "queue_error", "call_error", "complete_error"]) {
		const h = harness();
		let polls = 0;
		const notify = watchers(
			BACKGROUND_CONTEXT,
			() => h,
			async () => ({ state, summary: "", analysisState: ++polls === 1 ? "pending" : "ready" }),
			tick,
		);
		notify(api, call);
		await settle();
		assert.equal(polls, 2);
		assert.match(h.inputs[0]?.[1].text ?? "", /call ended/);
	}
});
