import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { promisify } from "node:util";
import {
	assertRecipient,
	reserveRecipient,
	sanitizeResult,
	suppressRecipient,
	validatePrivacy,
} from "../protection.ts";

it("checks tasks, descriptions and field names without echoing input", () => {
	const field = { name: "hours", description: "When open?", type: "string" } as const;
	for (const s of [
		"WiFi password",
		"verification-code",
		"4111 1111 1111 1111",
		"123-45-6789",
		"bank details",
		"sk-example",
		"one-time code",
		"ＣＶＶ",
		"API_KEY",
		"pass\u200bcode",
	]) {
		assert.throws(() => validatePrivacy(s, []), /sensitive/);
		assert.throws(() => validatePrivacy("Ask", [{ ...field, description: s }]), /sensitive/);
		assert.equal(sanitizeResult(s), "[redacted]");
	}
	for (const name of [
		"apiKey",
		"account_number",
		"userPIN",
		"cardNumber",
		"routingNumber",
		"accessToken",
		"dateOfBirth",
	])
		assert.throws(() => validatePrivacy("Ask", [{ ...field, name }]), /sensitive/);
});

it("keeps factual inquiries and ordinary results but omits contact details", () => {
	for (const text of [
		"Do you take credit cards?",
		"Price $19.99; open 9-5",
		"2026-12-20",
		"ZIP code and parking availability",
		"spinning classes",
	]) {
		validatePrivacy(text, []);
		assert.equal(sanitizeResult(text), text);
	}
	for (const s of ["Call (202) 555-0101", "Send to person@example.invalid", "+12025550101"])
		assert.equal(sanitizeResult(s), "[redacted]");
});

const to = "+12025550101";
async function temp(t: TestContext) {
	const home = await mkdtemp(join(tmpdir(), "recipient-"));
	t.after(() => rm(home, { recursive: true, force: true }));
	return home;
}

it("serializes reservations across processes", async (t) => {
	const home = await temp(t);
	const code = `import {reserveRecipient} from ${JSON.stringify(new URL("../protection.ts", import.meta.url).href)};
try {await reserveRecipient(process.argv[1],process.argv[2]); console.log('ok')}catch(e){if(!e.message.includes('cooldown'))throw e;console.log('blocked')}`;
	const results = await Promise.all(
		Array.from({ length: 4 }, () =>
			promisify(execFile)(process.execPath, ["--input-type=module", "-e", code, home, to]),
		),
	);
	assert.equal(results.filter((r) => r.stdout.trim() === "ok").length, 1);
});

it("applies a rolling minute per number and only releases the matching reservation", async (t) => {
	const home = await temp(t);
	t.mock.timers.enable({ apis: ["Date"], now: 59999 });
	const old = await reserveRecipient(home, to);
	await assertRecipient(home, to);
	await reserveRecipient(home, "+12025550102");
	t.mock.timers.tick(59999);
	await assert.rejects(reserveRecipient(home, to), /cooldown/);
	t.mock.timers.tick(1);
	const release = await reserveRecipient(home, to);
	await old();
	await assert.rejects(reserveRecipient(home, to), /cooldown/);
	await release();
	await reserveRecipient(home, to);
});

it("persists private explicit suppression independently of cooldown and fails closed", async (t) => {
	const home = await temp(t);
	const release = await reserveRecipient(home, to);
	await suppressRecipient(home, to);
	await suppressRecipient(home, to);
	await release();
	await assert.rejects(assertRecipient(home, to), /opted out/);
	await assert.rejects(reserveRecipient(home, to), /opted out/);
	await assertRecipient(home, "+12025550102");
	const dir = join(home, ".local", "state", "relay-calls", "recipients");
	const file = join(dir, "state.sqlite");
	assert.equal((await stat(dir)).mode & 0o077, 0);
	assert.equal((await stat(file)).mode & 0o077, 0);
	assert.ok(!(await readFile(file)).includes(to));
	await chmod(file, 0o644);
	await assert.rejects(assertRecipient(home, to), /private/);
});
