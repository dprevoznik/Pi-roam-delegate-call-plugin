import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { consumeApproval, promptApproval } from "../grants.ts";

async function fixture(t: TestContext) {
	const home = await mkdtemp(join(tmpdir(), "relay-approval-"));
	t.after(() => rm(home, { recursive: true, force: true }));
	const dir = join(home, ".local", "state", "relay-calls", "approvals");
	const grant = async (confirmation = "approve", to = "+12025550101", task = "Ask when they close.") => {
		const replies = ["personal", to, task, confirmation];
		return promptApproval(home, async () => replies.shift() ?? assert.fail("Unexpected question"));
	};
	return { home, dir, grant };
}

it("stores only a private digest and binds every field exactly", async (t) => {
	const { home, dir, grant } = await fixture(t);
	const args = await grant();
	assert.ok(args);
	const files = await readdir(dir);
	assert.equal(files.length, 1);
	const key = files[0] ?? assert.fail();
	assert.match(key, /^[a-f0-9]{64}$/);
	const info = await stat(join(dir, key));
	assert.equal(info.size, 0);
	assert.equal(info.mode & 0o777, 0o600);
	assert.equal((await stat(dir)).mode & 0o777, 0o700);
	for (const change of [
		{ name: "Personal" },
		{ to: "+12025550102" },
		{ requestId: "different" },
		{ task: `${args.task} ` },
	])
		await assert.rejects(consumeApproval(home, { ...args, ...change }), /not permitted/);
	await consumeApproval(home, args);
	assert.deepEqual(await readdir(dir), []);
	await assert.rejects(consumeApproval(home, args), /not permitted/);
});
it("allows only one concurrent consumer", async (t) => {
	const { home, grant } = await fixture(t);
	const args = await grant();
	assert.ok(args);
	const results = await Promise.allSettled(Array.from({ length: 16 }, () => consumeApproval(home, args)));
	assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
});
it("fails closed on expired or future timestamps", async (t) => {
	const { home, dir, grant } = await fixture(t);
	for (const offset of [-301000, 60000]) {
		const args = await grant();
		assert.ok(args);
		const time = new Date(Date.now() + offset);
		await utimes(join(dir, (await readdir(dir))[0] ?? assert.fail()), time, time);
		await assert.rejects(consumeApproval(home, args), /not permitted/);
	}
});
it("creates nothing on cancellation or invalid destination", async (t) => {
	const { dir, grant } = await fixture(t);
	assert.equal(await grant("yes"), undefined);
	await assert.rejects(grant("approve", "owner"), /Invalid/);
	await assert.rejects(stat(dir), { code: "ENOENT" });
});

it("rejects common credential and payment patterns before review", async (t) => {
	const { grant, dir } = await fixture(t);
	for (const task of [
		"Ask for the bank account balance",
		"Report my date of birth",
		"Share my PIN 1234",
		"API_KEY=example",
		"Read 4111 1111 1111 1111",
	])
		await assert.rejects(grant("approve", undefined, task), /Invalid/);
	await assert.rejects(stat(dir), { code: "ENOENT" });
});
it("reviews and binds effective caller, minutes, rate and purpose", async (t) => {
	const { home } = await fixture(t);
	const settings = { from: "+12025550102", minutes: 4, centsPerMinute: 12, purpose: "inquiry" as const };
	const replies = ["personal", "+12025550101", "Ask when they close.", "approve"];
	let review = "";
	const args = await promptApproval(
		home,
		async (text) => {
			review = text;
			return replies.shift() ?? assert.fail();
		},
		() => settings,
	);
	assert.ok(args);
	assert.match(review, /\+12025550102.*4 min.*inquiry.*12 cents.*48 cents/);
	const approved = { ...args, ...settings };
	for (const change of [
		{ from: "+12025550103" },
		{ minutes: 3 },
		{ centsPerMinute: 13 },
		{ purpose: "notification" as const },
	])
		await assert.rejects(consumeApproval(home, { ...approved, ...change }), /not permitted/);
	await consumeApproval(home, approved);
});
