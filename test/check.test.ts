import assert from "node:assert/strict";
import { it } from "node:test";
import { readiness } from "../check.ts";

const read = async () => ({
	provider: "bland" as const,
	apiKey: "sensitive",
	profiles: { example: { description: "Example", allowed: ["+12025550199"] } },
});
it("checks offline by default and verifies only on request, without a caller ID", async () => {
	const seen: string[] = [];
	const verify = async (key: string) => {
		seen.push(key);
	};
	const offline = await readiness(undefined, read, verify);
	assert.equal(offline.configured, true);
	assert.equal(offline.provider, "not_checked");
	assert.deepEqual(seen, []);
	assert.equal((await readiness(true, read, verify)).provider, "verified");
	assert.deepEqual(seen, ["sensitive"]);
});
it("never verifies ambiguous or unreadable configuration", async () => {
	let verified = false;
	for (const load of [
		async () => {
			throw Error("sensitive");
		},
		async () => ({ ...(await read()), provider: undefined }) as unknown as Awaited<ReturnType<typeof read>>,
	]) {
		const result = await readiness(true, load, async () => {
			verified = true;
		});
		assert.equal(result.configured, false);
		assert.equal(result.provider, "not_checked");
		assert.doesNotMatch(JSON.stringify(result), /sensitive/);
	}
	assert.equal(verified, false);
});
it("hides account details and provider errors", async () => {
	const result = await readiness(true, read, async () => {
		throw Error("sensitive example +12025550199");
	});
	assert.equal(result.configured, true);
	assert.equal(result.provider, "unavailable");
	assert.doesNotMatch(JSON.stringify(result), /sensitive|1202555|example/);
});
