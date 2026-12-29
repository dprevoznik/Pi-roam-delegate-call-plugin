import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { promisify } from "node:util";
import { hash, journal } from "../history.ts";
import { reserveLimits, usage } from "../limits.ts";

const name = "home",
	to = "+12025550101",
	scope = { name, allowed: [to] },
	key = hash(name, "test"),
	fp = hash("example");
async function temp(t: TestContext) {
	const home = await mkdtemp(join(tmpdir(), "relay-ledger-"));
	t.after(() => rm(home, { recursive: true, force: true }));
	return home;
}
async function start(home: string, id = key) {
	const record = await journal(home).reserve(id, fp, name, to, false, []);
	assert.ok(typeof record !== "string");
	return record;
}
it("publishes a recoverable reservation immediately and exposes only matching completed receipts", async (t) => {
	const home = await temp(t),
		log = journal(home);
	const pending = await start(home);
	assert.deepEqual(await journal(home).find(key, scope), pending);
	assert.equal(await log.lookup(key, fp, scope), undefined);
	await assert.rejects(start(home), /reserved/);
	await log.complete(pending, "first");
	await journal(home).complete(pending, "first");
	assert.equal(await log.lookup(key, fp, scope), "first");
	assert.equal(await log.lookup(key, hash("other"), scope), undefined);
	assert.equal(await log.lookup(key, fp, { name, allowed: [] }), undefined);
	await assert.rejects(log.release(pending), /conflict/);
	await assert.rejects(log.complete(pending, "second"), /conflict/);
	const other = await start(home, hash("other"));
	await assert.rejects(log.complete(other, "first"), /conflict/);
	assert.deepEqual(
		(await log.history(scope)).map((row) => row.callId),
		["first"],
	);
});
it("rejects stale release and completion after denial and replacement", async (t) => {
	const home = await temp(t),
		log = journal(home),
		old = await start(home);
	await log.release(old);
	const current = await start(home);
	await assert.rejects(log.release(old), /conflict/);
	await assert.rejects(log.complete(old, "stale"), /conflict/);
	assert.deepEqual(await log.find(key, scope), current);
});
it("repairs a crash between receipt and request publication without overwriting the first ID", async (t) => {
	const home = await temp(t),
		log = journal(home),
		pending = await start(home);
	await log.complete(pending, "original");
	await writeFile(
		join(home, ".local", "state", "relay-calls", "bland", "committing"),
		JSON.stringify({ ...pending, callId: "original" }),
	);
	await writeFile(join(home, ".local", "state", "relay-calls", "bland", `request-${key}`), JSON.stringify(pending));
	await assert.rejects(journal(home).complete(pending, "different"), /conflict/);
	assert.equal((await log.find(key, scope)).callId, "original");
	assert.equal(await log.lookup(key, fp, scope), "original");
});
it("reads reserved minutes without creating state, respects UTC windows and clamps remaining minutes", async (t) => {
	const home = await temp(t);
	t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-01-30T23:59:59Z") });
	assert.deepEqual(await usage(home), {
		callsToday: 0,
		minutesToday: 0,
		minutesMonth: 0,
		remainingMinutesToday: 30,
		remainingMinutesMonth: 120,
	});
	assert.deepEqual(await readdir(home), []);
	await assert.rejects(reserveLimits(home, "denied", 31), /limit exceeded/);
	assert.equal((await usage(home)).callsToday, 0);
	await reserveLimits(home, "a", 4);
	t.mock.timers.tick(1000);
	await reserveLimits(home, "b", 2);
	assert.deepEqual(await usage(home, { maxMinutesPerDay: 3, maxMinutesPerMonth: 5 }), {
		callsToday: 1,
		minutesToday: 2,
		minutesMonth: 6,
		remainingMinutesToday: 1,
		remainingMinutesMonth: 0,
	});
	t.mock.timers.tick(86400000);
	assert.equal((await usage(home)).minutesMonth, 0);
});

it("serializes conflicting recoveries across processes", async (t) => {
	const home = await temp(t),
		pending = await start(home);
	const script = `import {journal} from ${JSON.stringify(new URL("../history.ts", import.meta.url).href)};
try{await journal(process.argv[1]).complete(${JSON.stringify(pending)},process.argv[2]);console.log(process.argv[2]);}
catch(e){if(!e.message.includes('conflict'))throw e;}`;
	const results = await Promise.all(
		["one", "two", "three"].map((id) =>
			promisify(execFile)(process.execPath, ["--input-type=module", "-e", script, home, id]),
		),
	);
	const winners = results.map((r) => r.stdout.trim()).filter(Boolean);
	assert.equal(winners.length, 1);
	assert.deepEqual(
		(await journal(home).history(scope)).map((r) => r.callId),
		winners,
	);
});
it("reconciles legacy pending requests and checks scope before exposing legacy IDs", async (t) => {
	const home = await temp(t),
		log = journal(home),
		dir = join(home, ".local", "state", "relay-calls", "bland");
	const pending = await start(home);
	delete pending.reservation;
	await writeFile(join(dir, `request-${key}`), JSON.stringify(pending));
	await writeFile(join(dir, `call-${hash("legacy")}`), JSON.stringify({ ...pending, callId: "legacy" }));
	assert.equal((await log.find(key, scope)).callId, "legacy");
	const old = hash(name, "old");
	await writeFile(join(dir, `request-${old}`), `older:${fp}`);
	await writeFile(join(dir, `call-${hash("older")}`), hash(name, "older", to));
	assert.equal(await log.lookup(old, fp, scope), "older");
	assert.equal(await log.lookup(old, fp, { name, allowed: [] }), undefined);
});
