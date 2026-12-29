import { homedir } from "node:os";
import { createInterface } from "node:readline/promises";
import { promptApproval } from "./grants.ts";

async function main() {
	if (process.argv.length !== 2 || !process.stdin.isTTY || !process.stdout.isTTY)
		throw Error("Interactive terminal required.");
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	try {
		const args = await promptApproval(homedir(), (prompt) => rl.question(prompt));
		if (args)
			console.log(
				`Approved for five minutes. No extraction. Give the agent these exact dispatch inputs:\n${JSON.stringify(args, null, 2)}`,
			);
		else console.log("Cancelled.");
	} finally {
		rl.close();
	}
}
if (import.meta.main)
	main().catch(() => {
		console.error("Approval stopped. Check terminal, inputs and private directory permissions.");
		process.exitCode = 1;
	});
