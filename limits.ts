import { createHash } from "node:crypto";
import { mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type Limits = {
	maxCallsPerHour?: number;
	maxCallsPerDay?: number;
	maxMinutesPerDay?: number;
	maxMinutesPerMonth?: number;
	centsPerMinute?: number;
	maxCentsPerDay?: number;
	maxCentsPerMonth?: number;
};

const defaults = { maxCallsPerHour: 5, maxCallsPerDay: 20, maxMinutesPerDay: 30, maxMinutesPerMonth: 120 };
const fields = new Set([...Object.keys(defaults), "centsPerMinute", "maxCentsPerDay", "maxCentsPerMonth"]);

export function validateLimits(limits: Limits = {}): void {
	if (
		!limits ||
		typeof limits !== "object" ||
		Array.isArray(limits) ||
		Object.entries(limits).some(
			([name, value]) => !fields.has(name) || (value !== undefined && (!Number.isSafeInteger(value) || value < 1)),
		)
	)
		throw Error("Invalid call limits. Use positive whole numbers for supported settings.");
	if (
		(limits.centsPerMinute !== undefined) !==
		(limits.maxCentsPerDay !== undefined || limits.maxCentsPerMonth !== undefined)
	)
		throw Error("Cost limits require centsPerMinute and at least one daily or monthly cents cap.");
}

class LimitExceeded extends Error {}

export async function reserveLimits(home: string, key: string, minutes: number, limits: Limits = {}): Promise<void> {
	validateLimits(limits);
	if (!key || !Number.isSafeInteger(minutes) || minutes < 1) throw Error("Invalid call reservation.");
	const {
		maxCallsPerHour = defaults.maxCallsPerHour,
		maxCallsPerDay = defaults.maxCallsPerDay,
		maxMinutesPerDay = defaults.maxMinutesPerDay,
		maxMinutesPerMonth = defaults.maxMinutesPerMonth,
		centsPerMinute,
		maxCentsPerDay,
		maxCentsPerMonth,
	} = limits;
	try {
		const dir = join(home, ".local", "state", "relay-calls");
		await mkdir(dir, { recursive: true, mode: 0o700 });
		const db = new DatabaseSync(join(dir, "limits.sqlite"), { timeout: 2000 });
		try {
			// Take the cross-process writer lock before reading usage or sampling time.
			db.exec(`
				BEGIN IMMEDIATE;
				CREATE TABLE IF NOT EXISTS reservations (
					id TEXT PRIMARY KEY,
					hour TEXT NOT NULL,
					minutes INTEGER NOT NULL CHECK(minutes > 0)
				) STRICT;
				CREATE INDEX IF NOT EXISTS by_hour ON reservations(hour);
			`);
			const hour = new Date().toISOString().slice(0, 13);
			const usage = totals(db, hour);
			const day = usage.dayMinutes + minutes;
			const month = usage.monthMinutes + minutes;
			if (
				usage.hourly >= maxCallsPerHour ||
				usage.daily >= maxCallsPerDay ||
				day > maxMinutesPerDay ||
				month > maxMinutesPerMonth
			)
				throw new LimitExceeded("Local call or minute limit exceeded.");
			if (
				centsPerMinute &&
				((maxCentsPerDay && day * centsPerMinute > maxCentsPerDay) ||
					(maxCentsPerMonth && month * centsPerMinute > maxCentsPerMonth))
			)
				throw new LimitExceeded("Local estimated cost limit exceeded.");
			db.prepare("INSERT INTO reservations(id,hour,minutes) VALUES(?,?,?)").run(
				createHash("sha256").update(key).digest("hex"),
				hour,
				minutes,
			);
			db.exec("COMMIT");
		} finally {
			// Closing rolls back a pending transaction, including on a denied reservation.
			db.close();
		}
	} catch (error) {
		if (error instanceof LimitExceeded) throw error;
		throw Error("Could not reserve local call limits.");
	}
}

function totals(db: DatabaseSync, hour: string) {
	const usage = db
		.prepare(`
			SELECT count(*) FILTER (WHERE hour = ?) AS hourly,
				count(*) FILTER (WHERE hour >= ?) AS daily,
				coalesce(sum(minutes) FILTER (WHERE hour >= ?), 0) AS dayMinutes,
				coalesce(sum(minutes), 0) AS monthMinutes
			FROM reservations WHERE hour >= ? AND hour <= ?
		`)
		.get(hour, hour.slice(0, 10), hour.slice(0, 10), hour.slice(0, 7), hour);
	if (!usage || Object.values(usage).some((value) => !Number.isSafeInteger(value))) throw Error();
	return {
		hourly: Number(usage.hourly),
		daily: Number(usage.daily),
		dayMinutes: Number(usage.dayMinutes),
		monthMinutes: Number(usage.monthMinutes),
	};
}

export async function usage(home: string, limits: Limits = {}) {
	validateLimits(limits);
	const file = join(home, ".local", "state", "relay-calls", "limits.sqlite");
	let counts = { daily: 0, dayMinutes: 0, monthMinutes: 0 };
	try {
		const exists = await stat(file).catch((e) => {
			if (e.code !== "ENOENT") throw e;
			return undefined;
		});
		if (exists) {
			const db = new DatabaseSync(file, { readOnly: true, timeout: 2000 });
			try {
				// A denied first attempt rolls back table creation as well.
				if (db.prepare("SELECT 1 FROM sqlite_schema LIMIT 1").get())
					counts = totals(db, new Date().toISOString().slice(0, 13));
			} finally {
				db.close();
			}
		}
	} catch {
		throw Error("Could not read local call limits.");
	}
	const { daily: callsToday, dayMinutes: minutesToday, monthMinutes: minutesMonth } = counts;
	return {
		callsToday,
		minutesToday,
		minutesMonth,
		remainingMinutesToday: Math.max(0, (limits.maxMinutesPerDay ?? defaults.maxMinutesPerDay) - minutesToday),
		remainingMinutesMonth: Math.max(0, (limits.maxMinutesPerMonth ?? defaults.maxMinutesPerMonth) - minutesMonth),
	};
}
