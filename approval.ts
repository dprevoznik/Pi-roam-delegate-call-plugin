import { homedir } from "node:os";
import { createInterface } from "node:readline/promises";
import { config } from "./calls.ts";
import { promptApproval } from "./grants.ts";

async function main() {
	if (process.argv.length !== 2 || !process.stdin.isTTY || !process.stdout.isTTY)
		throw Error("Interactive terminal required.");
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	try {
		const c = await config();
		const args = await promptApproval(
			homedir(),
			(prompt) => rl.question(prompt),
			(name) => {
				const p = Object.hasOwn(c.profiles, name) ? c.profiles[name] : undefined;
				if (!p) throw Error("Invalid profile");
				return {
					from: p.from,
					minutes: Math.floor((p.maxDurationMs ?? 180000) / 60000),
					centsPerMinute: c.limits?.centsPerMinute,
				};
			},
		);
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
