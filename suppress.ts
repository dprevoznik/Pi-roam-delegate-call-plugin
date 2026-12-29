// Manual local recipient opt-out. Never accept a number through shell arguments or a provider summary.
import { homedir } from "node:os";
import { createInterface } from "node:readline/promises";
import { suppressRecipient } from "./protection.ts";

async function main() {
	if (!process.stdin.isTTY || !process.stdout.isTTY || process.argv.length !== 2) throw Error();
	const rl = createInterface({ input: process.stdin, output: process.stdout, historySize: 0 });
	try {
		const to = (await rl.question("Recipient who opted out (+ and country code, Enter cancels): ")).trim();
		if (!to) return;
		if (!/^\+[1-9]\d{7,14}$/.test(to)) throw Error();
		if (
			(await rl.question(`Block future calls to ${to} across all local profiles? Type block: `)).trim() !== "block"
		) {
			console.log("Cancelled.");
			return;
		}
		await suppressRecipient(homedir(), to);
		console.log("Blocked locally. This does not stop an active call or affect other machines.");
	} finally {
		rl.close();
	}
}
if (import.meta.main)
	main().catch(() => {
		console.error(
			"Could not confirm suppression. Check the E.164 number, interactive terminal and local state permissions.",
		);
		process.exitCode = 1;
	});
