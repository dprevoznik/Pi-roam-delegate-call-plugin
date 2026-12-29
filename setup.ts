// Run `node setup.ts` in a trusted terminal on the worker, not in chat.
import { lstatSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { readiness } from "./check.ts";
import { DeviceLoginError, type LoginOptions, login } from "./login.ts";

class SetupError extends Error {}
const phone = /^\+[1-9]\d{7,14}$/;
type Ask = (prompt: string, hidden?: boolean) => Promise<string>;

export async function connectBland(options: Omit<LoginOptions, "apiKey">, ask: Ask, manual = false) {
	let prefix = "";
	if (!manual) {
		try {
			await login(options);
			return true;
		} catch (error) {
			if (!(error instanceof DeviceLoginError))
				throw new SetupError(
					"Bland login could not finish. Check connectivity and local permissions. If you approved, review Bland Settings > API Keys before retrying with node setup.ts --key.",
				);
			if (!error.forbidden) throw new SetupError(`${error.message} Retry later or use node setup.ts --key.`);
			prefix = "Bland blocked browser sign-in (HTTP 403). You can use an API key instead.\n";
		}
	}
	const apiKey = (
		await ask(
			`${prefix}Open https://app.bland.ai → Settings > API Keys. Never share keys in chat.\nBland API key (hidden; Enter cancels): `,
			true,
		)
	).trim();
	if (!apiKey) return false;
	try {
		await login({ ...options, apiKey });
		return true;
	} catch {
		throw new SetupError(
			"Could not verify or save the Bland key. Check the key, account status, connectivity and local file permissions, then retry node setup.ts --key.",
		);
	}
}

async function main() {
	const mode = process.argv.slice(2).join(" ");
	if (mode === "--check") {
		const result = await readiness(true);
		if (result.provider !== "verified") throw new SetupError(result.next);
		console.log(result.next);
		return;
	}
	if (!["", "--bland", "--key", "--chat", "--disconnect"].includes(mode))
		throw new SetupError("Usage: node setup.ts [--bland | --key | --check | --chat | --disconnect]");
	const { stdin, stdout } = process;
	if (!stdin.isTTY || !stdout.isTTY)
		throw new SetupError("Run node setup.ts in an interactive terminal on the worker.");
	let muted = false;
	const output = new Writable({
		write(chunk, _encoding, done) {
			if (!muted) stdout.write(chunk);
			done();
		},
	});
	const rl = createInterface({ input: stdin, output, terminal: true, historySize: 0 });
	const stop = new AbortController();
	rl.on("close", () => stop.abort());
	const ask: Ask = async (prompt, hidden = false) => {
		if (!hidden) return rl.question(prompt, { signal: stop.signal });
		muted = true;
		try {
			stdout.write(prompt);
			return await rl.question("", { signal: stop.signal });
		} finally {
			muted = false;
			stdout.write("\n");
		}
	};
	try {
		const path = join(homedir(), ".config", "relay-calls", "config.json");
		const pairing = join(homedir(), ".config", "relay-calls", "chat-approver");
		if (mode === "--chat") {
			if (!lstatSync(path, { throwIfNoEntry: false })?.isFile())
				throw new SetupError("Configure Bland first with node setup.ts.");
			if (lstatSync(pairing, { throwIfNoEntry: false })) {
				if ((await ask("Disable chat approvals for this worker? Type disable: ")) === "disable") {
					unlinkSync(pairing);
					console.log("Chat approvals disabled.");
				} else console.log("Cancelled.");
				return;
			}
			const fingerprint = (
				await ask(
					"Ask Pi in your own chat for your delegate-call pairing fingerprint. Paste those 64 hex characters here: ",
				)
			).trim();
			if (!/^[a-f0-9]{64}$/.test(fingerprint)) throw new SetupError("Invalid fingerprint. No changes made.");
			if (
				(await ask("Allow this Pi person to approve paid calls to new numbers on this worker? Type pair: ")) !==
				"pair"
			) {
				console.log("Cancelled.");
				return;
			}
			writeFileSync(pairing, fingerprint, { flag: "wx", mode: 0o600 });
			console.log("Chat approvals enabled. No call placed.");
			return;
		}
		if (mode === "--disconnect") {
			const info = lstatSync(path, { throwIfNoEntry: false });
			if (!info?.isFile()) throw new SetupError("No regular configuration file to remove.");
			if (JSON.parse(readFileSync(path, "utf8")).provider !== "bland")
				throw new SetupError("Disconnect supports Bland configurations only.");
			const reply = await rl.question(
				"Delete the entire local Bland configuration, including custom profiles? This does not revoke keys or cancel a plan. Type disconnect: ",
			);
			if (reply.trim() === "disconnect") {
				rmSync(pairing, { force: true });
				unlinkSync(path);
				console.log("Local config removed. Revoke the key in Bland Settings > API Keys. Check Billing separately.");
			} else console.log("Cancelled.");
			return;
		}
		if (lstatSync(path, { throwIfNoEntry: false }))
			throw new SetupError(
				"delegate-call is already configured. Refusing to overwrite config.json. Run node setup.ts --check to verify access.",
			);
		if (process.env.RELAY_BLAND_API_KEY !== undefined)
			throw new SetupError("An environment key is set. Use manual configuration or unset it before running setup.");
		console.log(
			"delegate-call · Connect Bland AI\nNo test call. Only your number will be enabled. Approval saves a local key in a private plaintext file (mode 600).",
		);
		const owner = (
			await rl.question("Your own phone with country code (e.g. +12025550101), or Enter to cancel: ", {
				signal: stop.signal,
			})
		).trim();
		if (!owner) {
			console.log("Cancelled.");
			return;
		}
		if (!phone.test(owner)) throw new SetupError("Expected a phone number with + and country code.");
		const connected = await connectBland(
			{
				owner,
				display: (url, code) => {
					console.log(
						`\nOpen this link to approve delegate-call in your browser:\n${url}\nCode: ${code}\nChoose free credits if offered to skip a paid plan. Waiting for approval…`,
					);
				},
			},
			ask,
			mode === "--key",
		);
		if (!connected) {
			console.log("Cancelled.");
			return;
		}
		console.log("Bland connected. Personal profile ready. Verify access with node setup.ts --check. No call placed.");
	} finally {
		rl.close();
	}
}
if (import.meta.main)
	main().catch((error) => {
		console.error(
			error instanceof SetupError
				? error.message
				: "Setup stopped. Check local permissions and provider settings before retrying.",
		);
		process.exitCode = 1;
	});
