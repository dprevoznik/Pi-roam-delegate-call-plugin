import { callsPlugin } from "./plugin.ts";
export const messages = callsPlugin.messages({
	en: {
		title: "Delegate Call",
		note: "Agents can place paid calls to configured or individually approved numbers.",
		hidden: "delegate-call tools are hidden here.",
		check: "Check delegate-call setup without dialing",
		profiles: "List calling profiles",
		dispatch: "Place a call",
		usage: "View reserved calling minutes",
		history: "List local Bland call receipts",
		recover: "Recover a missing Bland call ID",
		cancel: "Stop a Bland call",
		status: "Read a call outcome",
	},
});
