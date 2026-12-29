import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { digest, preview } from "../chat-approval.ts";

it("only a subsequent owner reply approves the displayed task once", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "delegate-approval-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const src = join(import.meta.dirname, "..");
	for (const f of await readdir(src))
		if (/\.tsx?$|^(plugin|package)\.json$/.test(f)) await cp(join(src, f), join(root, f));
	// Isolate local state and replace only the provider. Exercise the actual dispatch gate.
	const dir = join(root, ".config", "relay-calls");
	await mkdir(dir, { recursive: true });
	await writeFile(
		join(dir, "config.json"),
		JSON.stringify({
			provider: "bland",
			apiKey: "fake",
			profiles: { personal: { description: "test", allowed: ["+12025550102"] } },
		}),
	);
	for (const f of ["calls.ts", "chat-approval.ts"]) {
		const path = join(root, f);
		await writeFile(path, (await readFile(path, "utf8")).replaceAll("homedir()", JSON.stringify(root)));
	}
	await writeFile(
		join(root, "bland.ts"),
		`export function bland(){return {dispatch:async()=>({callId:'call_mock',state:'queued'})}}`,
	);
	const file = join(root, "worker.ts");
	await writeFile(
		file,
		`import {readFileSync} from 'node:fs';\n` +
			(await readFile(file, "utf8")).replace(
				"chatApprovals();",
				`chatApprovals(undefined,()=>Number(readFileSync(${JSON.stringify(join(root, "clock"))},'utf8')));`,
			),
	);
	await writeFile(join(root, "clock"), "100");
	const s = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, ctx);
	try {
		const h = await testHarness(s, { plugins: [root] }, ctx);
		try {
			const person = await owner(s, ctx);
			await writeFile(join(dir, "chat-approver"), digest(person.person));
			const args = { name: "personal", to: "+12025550101", task: "Say hello.", requestId: "mock-test-123" };
			async function turn(
				message: string,
				task = args.task,
				shown = preview({ ...args, task }),
				requestId = args.requestId,
			) {
				h.respond([
					fauxAssistantMessage(
						[
							fauxToolCall("codemode", {
								code: `return await tools.relay__calls__tools__dispatch(${JSON.stringify({ ...args, task, requestId })})`,
							}),
						],
						{ stopReason: "toolUse" },
					),
					fauxAssistantMessage([fauxText(shown)]),
				]);
				await h.ask(message, ctx);
				return h.results().at(-1)?.text ?? "";
			}
			h.respond([
				fauxAssistantMessage(
					[fauxToolCall("codemode", { code: "return await tools.relay__calls__tools__check({pairChat:true})" })],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage([fauxText("Done")]),
			]);
			await h.ask("Give me my pairing fingerprint", ctx);
			assert.ok(h.results().at(-1)?.text.includes(digest(person.person)));
			assert.match(await turn("Approve"), /approval_required/);
			assert.match(await turn("Approve", "Something else"), /approval_required/);
			assert.match(await turn("No"), /declined/);
			assert.match(await turn("Approve", args.task, "Some unrelated question"), /approval_required/);
			assert.match(await turn("Approve"), /approval_required/);
			assert.match(await turn("Approve", args.task, preview(args), "different-id"), /approval_required/);
			assert.match(await turn("Approve"), /approval_required/);
			assert.match(await turn("Approve the other change"), /approval_required/);
			await writeFile(join(root, "clock"), "300100");
			assert.match(await turn("Approve"), /approval_required/);
			assert.match(await turn("Approve!"), /call_mock/);
			assert.match(await turn("Approve"), /approval_required/);
			await writeFile(join(dir, "chat-approver"), digest("someone-else"));
			assert.match(await turn("Approve"), /Destination not permitted/);
		} finally {
			await h.close(ctx);
		}
	} finally {
		await s.close(ctx);
	}
});
