import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { login } from "../login.ts";

const owner = "+12025550101";
const start = {
	device_code: "secret",
	user_code: "ABCD-1234",
	verification_url_complete: "https://app.bland.ai/agent-setup?code=ABCD-1234",
	interval: 5,
	expires_in: 900,
};
const approved = { status: "approved", api_key: "fake-key", phone_number: "+12025550102" };
function fixture(t: TestContext, ...responses: unknown[]) {
	const home = mkdtempSync(join(tmpdir(), "relay-login-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	const dir = join(home, ".config", "relay-calls");
	const file = join(dir, "config.json");
	const delays: number[] = [];
	const queue: unknown[] = [start, ...responses];
	const request: typeof fetch = async (url, init) => {
		if (String(url) === "https://api.bland.ai/v1/me") {
			assert.equal(init?.method, "GET");
			assert.equal(new Headers(init.headers).get("Authorization"), "Bearer fake-key");
			return Response.json({ status: "active" });
		}
		const first = queue.length === responses.length + 1;
		assert.equal(url, `https://api.bland.ai/v1/agent/onboarding/${first ? "start" : "poll"}`);
		assert.equal(init?.method, "POST");
		assert.deepEqual(
			JSON.parse(String(init.body)),
			first ? { client_name: "delegate-call" } : { device_code: start.device_code },
		);
		const data = queue.shift() ?? assert.fail("Unexpected request");
		return data instanceof Response ? data : Response.json({ data });
	};
	const display = t.mock.fn((url: string, code: string) => {
		assert.equal(url, start.verification_url_complete);
		assert.equal(code, start.user_code);
	});
	const wait = async (ms: number) => {
		delays.push(ms);
	};
	return { dir, file, delays, display, options: { home, owner, display, request, wait } };
}
it("polls after pending and rate limits, saves privately once, returns no key", async (t) => {
	const f = fixture(
		t,
		{ status: "pending", interval: 6 },
		Response.json({}, { status: 429, headers: { "retry-after": "11" } }),
		Response.json({ errors: [{ interval: 12 }] }, { status: 429 }),
		approved,
	);
	assert.equal(await login(f.options), undefined);
	assert.deepEqual(f.delays, [5000, 6000, 11000, 12000]);
	assert.equal(f.display.mock.callCount(), 1);
	assert.equal(statSync(f.dir).mode & 0o777, 0o700);
	assert.equal(statSync(f.file).mode & 0o777, 0o600);
	const raw = readFileSync(f.file, "utf8");
	assert.deepEqual(JSON.parse(raw), {
		provider: "bland",
		apiKey: "fake-key",
		profiles: {
			personal: { owner, allowed: [owner], description: "Inquiries and notifications", from: approved.phone_number },
		},
	});
	await assert.rejects(login(f.options), /Not overwriting/);
	assert.equal(readFileSync(f.file, "utf8"), raw);
});
it("omits from on free credits", async (t) => {
	const f = fixture(t, { ...approved, phone_number: null });
	await login(f.options);
	assert.ok(!("from" in JSON.parse(readFileSync(f.file, "utf8")).profiles.personal));
});
it("rejects invalid owner before starting and never overwrites a concurrent setup", async (t) => {
	const f = fixture(t, approved);
	await assert.rejects(login({ ...f.options, owner: "123" }), /international/);
	await assert.rejects(login({ ...f.options, display: () => writeFileSync(f.file, "existing") }), { code: "EEXIST" });
	assert.equal(readFileSync(f.file, "utf8"), "existing");
});
it("stops on expiry or excessive backoff without storing credentials", async (t) => {
	for (const response of [
		{ status: "expired" },
		Response.json({}, { status: 429, headers: { "retry-after": "9999999" } }),
	]) {
		const f = fixture(t, response);
		await assert.rejects(login(f.options), /expired/);
		assert.deepEqual(f.delays, [5000]);
		assert.ok(!existsSync(f.file));
	}
});
it("checks manual key with no calls or device flow, saves only after verification", async (t) => {
	const f = fixture(t);
	const run = (status: string) =>
		login({
			...f.options,
			apiKey: "fake",
			request: async (url, init) => {
				assert.equal(String(url), "https://api.bland.ai/v1/me");
				assert.equal(init?.method, "GET");
				return Response.json({ status });
			},
		});
	await assert.rejects(run("inactive"));
	assert.equal(existsSync(f.file), false);
	await run("active");
	assert.equal(JSON.parse(readFileSync(f.file, "utf8")).apiKey, "fake");
	assert.equal(f.display.mock.callCount(), 0);
});
it("reports device polling 403 without exposing the response or saving credentials", async (t) => {
	const f = fixture(t, new Response("private", { status: 403 }));
	await assert.rejects(login(f.options), { forbidden: true, message: "Bland login failed (HTTP 403)." });
	assert.ok(!existsSync(f.file));
});

it("does not save an approved device key if account verification fails", async (t) => {
	const f = fixture(t, approved);
	await assert.rejects(
		login({
			...f.options,
			request: async (url, init) =>
				String(url).endsWith("/me") ? Response.json({ status: "inactive" }) : f.options.request(url, init),
		}),
	);
	assert.ok(!existsSync(f.file));
});
