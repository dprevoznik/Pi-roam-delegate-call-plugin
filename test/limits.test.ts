import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { promisify } from "node:util";
import { type Limits, reserveLimits, validateLimits } from "../limits.ts";

async function temp(t: TestContext) {
	const home = await mkdtemp(join(tmpdir(), "relay-limits-"));
	t.after(() => rm(home, { recursive: true, force: true }));
	t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-01-30T22:59:59Z") });
	return home;
}

it("serializes competing processes sharing a local home", async (t) => {
	const home = await temp(t);
	const script = `import {reserveLimits} from ${JSON.stringify(new URL("../limits.ts", import.meta.url).href)};
 import {mock} from 'node:test';
 mock.timers.enable({apis:['Date'],now:${Date.now()}});
 try {await reserveLimits(process.argv[1],process.argv[2],2,{maxMinutesPerDay:4});console.log('ok')}
 catch(e){if(!e.message.includes('limit exceeded'))throw e;console.log('denied')}`;
	const results = await Promise.all(
		Array.from({ length: 6 }, (_, i) =>
			promisify(execFile)(process.execPath, ["--input-type=module", "-e", script, home, `profile-${i}`]),
		),
	);
	assert.equal(results.filter((r) => r.stdout.trim() === "ok").length, 2);
	await assert.rejects(reserveLimits(home, "another", 1, { maxMinutesPerDay: 4 }), /limit exceeded/);
});

it("uses fixed UTC windows and leaves denied attempts out of the count", async (t) => {
	const home = await temp(t);
	const limits = { maxCallsPerHour: 1, maxCallsPerDay: 2, maxMinutesPerDay: 4, maxMinutesPerMonth: 5 };
	const book = (key: string, n = 1) => reserveLimits(home, key, n, limits);
	await book("a", 2);
	await assert.rejects(book("b"), /limit exceeded/);
	t.mock.timers.tick(1000);
	await assert.rejects(book("c", 3), /limit exceeded/);
	await book("d");
	await assert.rejects(reserveLimits(home, "e", 1, { maxCallsPerDay: 2 }), /limit exceeded/);
	t.mock.timers.tick(3600000);
	await book("f", 2);
	t.mock.timers.tick(3600000);
	await assert.rejects(book("g"), /limit exceeded/);
	t.mock.timers.tick(86400000);
	await book("h", 4);
});

it("defaults to five per hour and enforces cost on all reserved minutes at current rate", async (t) => {
	const home = await temp(t);
	for (let i = 0; i < 5; i++) await reserveLimits(home, String(i), 1);
	await assert.rejects(reserveLimits(home, "six", 1), /limit exceeded/);
	t.mock.timers.tick(1000);
	const limits = { centsPerMinute: 10, maxCentsPerDay: 60, maxCentsPerMonth: 70 };
	await reserveLimits(home, "paid", 1, limits);
	await assert.rejects(reserveLimits(home, "daily", 1, limits), /cost limit/);
	t.mock.timers.tick(3600000);
	await reserveLimits(home, "tomorrow", 1, limits);
	await assert.rejects(reserveLimits(home, "monthly", 1, limits), /cost limit/);
});

it("fails closed on invalid input, duplicate keys and database errors without disclosing details", async (t) => {
	const home = await temp(t);
	validateLimits();
	for (const input of [
		null,
		[],
		{ bad: 1 },
		{ maxCallsPerDay: 0 },
		{ maxMinutesPerDay: 1.5 },
		{ maxCentsPerDay: 23 },
		{ centsPerMinute: 10 },
		{ maxMinutesPerMonth: Infinity },
	])
		assert.throws(() => validateLimits(input as Limits), /limits/);
	for (const n of [0, -1, 0.1, NaN, Infinity]) await assert.rejects(reserveLimits(home, "private", n), /Invalid/);
	await reserveLimits(home, "private", 1);
	const safe = /^Error: Could not reserve local call limits\.$/;
	await assert.rejects(reserveLimits(home, "private", 1), safe);
	await writeFile(join(home, ".local", "state", "relay-calls", "limits.sqlite"), "corrupted database private");
	await assert.rejects(reserveLimits(home, "private2", 1), safe);
});
