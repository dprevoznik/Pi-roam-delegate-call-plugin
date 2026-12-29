import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { client } from "../calls.ts";

async function smoke(root: string) {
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
			const result = h.results()[0]?.text ?? "";
			assert.match(result, /"configured":\s*false/);
			assert.match(result, /not_checked/);
			assert.match(result, /config_missing/);
		} finally {
			await h.close(context);
		}
	} finally {
		await server.close(context);
	}
}

// Start the host itself under a clean HOME, before importing the SDK or starting workers.
if (process.argv[2] === "--isolated-smoke") {
	await smoke(join(process.cwd(), "source"));
} else {
	it("loads unmodified source without npm install, credentials or a provider", async (t) => {
		const home = await mkdtemp(join(tmpdir(), "delegate-dist-"));
		t.after(() => rm(home, { recursive: true, force: true }));
		const root = join(home, "source");
		const repo = dirname(import.meta.dirname);
		for (const file of await readdir(repo)) {
			if (/\.tsx?$|^(plugin|package)\.json$/.test(file)) await cp(join(repo, file), join(root, file));
		}
		const manifest = JSON.parse(await readFile(join(root, "plugin.json"), "utf8"));
		assert.equal(manifest.name, "relay.calls");
		assert.equal(manifest.version, JSON.parse(await readFile(join(root, "package.json"), "utf8")).version);
		execFileSync(
			process.execPath,
			[
				"--import",
				import.meta.resolve("@earendil-works/pi-roam/v1/testing/register"),
				import.meta.filename,
				"--isolated-smoke",
			],
			{ cwd: home, env: { HOME: home, PATH: `${dirname(process.execPath)}:/usr/bin:/bin` }, timeout: 90000 },
		);
	});

	it("recovers an existing 0.5 receipt without contacting Bland", async (t) => {
		const home = await mkdtemp(join(tmpdir(), "delegate-upgrade-"));
		t.after(() => rm(home, { recursive: true, force: true }));
		const dir = join(home, ".local", "state", "relay-calls", "bland");
		await mkdir(dir, { recursive: true });
		const hash = (...parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
		const name = "personal",
			to = "+12025550101",
			requestId = "old-task-001",
			callId = "call_old",
			task = "What are your hours?";
		const key = hash(name, requestId);
		const receipt = JSON.stringify({
			key,
			callId,
			profile: hash(name),
			destination: hash(name, to),
			once: false,
			fields: [],
			created: "2026-01-01T00:00:00.000Z",
			fingerprint: hash(to, task, null, 180000),
		});
		await writeFile(join(dir, `request-${key}`), receipt);
		await writeFile(join(dir, `call-${hash(callId)}`), receipt);
		const c = client(
			{ provider: "bland", apiKey: "dummy", profiles: { personal: { description: "inquiries", allowed: [to] } } },
			async () => assert.fail("unexpected provider request"),
			home,
		);
		assert.equal((await c.recover({ name, requestId })).callId, callId);
		assert.equal((await c.history({ name }))[0]?.callId, callId);
		assert.equal((await c.dispatch({ name, to, task, requestId })).callId, callId);
	});
}
