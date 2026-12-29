import assert from "node:assert/strict";
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";

const source = fileURLToPath(new URL("../", import.meta.url));
it("loads the native tool and runs a local check in a Pi session", async (t) => {
	// Exercise the distributed source without a development node_modules shadowing host modules.
	const root = await mkdtemp(join(tmpdir(), "relay-package-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	for (const file of await readdir(source))
		if (/\.tsx?$|^(plugin|package)\.json$/.test(file)) await cp(join(source, file), join(root, file));
	// Never access the installer's config or call a real endpoint, even in a misconfigured CI environment.
	await writeFile(
		join(root, "calls.ts"),
		`import { DispatchUncertain } from './bland.ts';export async function config(){return {provider:'bland'}};
 export function client(){return {profiles:()=>[{name:'personal'}],dispatch:async a=>{if(a.requestId==='synthetic-02')throw new DispatchUncertain('test');return {callId:'call_synthetic',state:'queued'}},status:async()=>({state:'completed',summary:'private response'})}}`,
	);
	// Keep pairing and usage reads in the fixture as well.
	for (const module of ["worker.ts", "chat-approval.ts"]) {
		const file = join(root, module);
		await writeFile(file, (await readFile(file, "utf8")).replaceAll("homedir()", JSON.stringify(root)));
	}
	const events = join(root, "events.ts");
	await writeFile(events, (await readFile(events, "utf8")).replace("sleep(15000,", "sleep(100,"));
	const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
	try {
		const h = await testHarness(server, { plugins: [root] }, context);
		try {
			h.respond([
				fauxAssistantMessage(
					[fauxToolCall("codemode", { code: "return await tools.relay__calls__tools__check({});" })],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage([fauxText("Done")]),
			]);
			assert.equal((await h.ask("Check setup.", context)).status, "done");
			assert.match(h.results()[0]?.text ?? "", /not_checked/);
			assert.match(h.results()[0]?.text ?? "", /disabled/);
			h.respond([
				fauxAssistantMessage(
					[fauxToolCall("codemode", { code: "return await tools.relay__calls__tools__usage({});" })],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage([fauxText("Checked")]),
			]);
			await h.ask("Local reservations?", context);
			assert.match(h.results().at(-1)?.text ?? "", /"remainingMinutesToday":\s*30/);
			h.respond([
				fauxAssistantMessage(
					[
						fauxToolCall("codemode", {
							code: `return await tools.relay__calls__tools__dispatch({name:'personal',to:'owner',requestId:'synthetic-02',task:'Example notification'})`,
						}),
					],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage([fauxText("Check recovery")]),
			]);
			await h.ask("Simulate timeout.", context);
			const uncertain = h.results().at(-1)?.text ?? "";
			assert.match(uncertain, /dispatch_uncertain/);
			assert.match(uncertain, /synthetic-02/);
			assert.match(uncertain, /Do not redial/);
			let notice = "";
			h.respond([
				fauxAssistantMessage(
					[
						fauxToolCall("codemode", {
							code: `return await tools.relay__calls__tools__dispatch({name:'personal',to:'owner',requestId:'synthetic-01',task:'Example notification',notify:true})`,
						}),
					],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage([fauxText("Queued.")]),
				(ctx) => {
					notice = JSON.stringify(ctx.messages.at(-1));
					return fauxAssistantMessage([fauxText("Noted.")]);
				},
			]);
			assert.equal((await h.ask("Simulate.", context)).status, "done");
			assert.match(h.results().at(-1)?.text ?? "", /"monitoring":\s*true/);
			for (let i = 0; i < 60 && !notice; i++) await new Promise((r) => setTimeout(r, 50));
			assert.match(notice, /call_synthetic.*call ended/);
			assert.doesNotMatch(notice, /private response/);
		} finally {
			await h.close(context);
		}
	} finally {
		await server.close(context);
	}
});

it("inherits old restrictions without overwriting independent v4 choices", async () => {
	const { migrateSwitches } = await import("../server.ts");
	assert.deepEqual(migrateSwitches(["status"], 3), ["status", "history", "recover", "usage"]);
	assert.deepEqual(migrateSwitches(["status"], 4), ["status", "usage"]);
	assert.deepEqual(migrateSwitches(["history"], 4), ["history", "usage"]);
	assert.deepEqual(migrateSwitches(["dispatch"], 4), ["dispatch"]);
});
