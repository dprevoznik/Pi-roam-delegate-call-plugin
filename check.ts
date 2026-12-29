import { bland } from "./bland.ts";
import { client, config } from "./calls.ts";

const diagnostics = new Map([
	[
		"config_missing",
		"Run node setup.ts in the plugin folder on the worker to connect Bland. Never paste credentials into chat.",
	],
	["config_unreadable", "Check worker account and read permissions for ~/.config/relay-calls/config.json."],
	["config_json", "Repair invalid JSON in config.json locally. Never share the file."],
	["config_provider", 'Check that config.json sets provider to "bland".'],
	["config_profiles", "Review profiles in config.json: descriptions, allowed numbers, owner, caller ID and duration."],
	["config_limits", "Review limits in config.json for valid positive integers and cost settings."],
	[
		"config_key",
		"Check the local API key. RELAY_BLAND_API_KEY overrides config.json, even if empty. Never share keys.",
	],
]);
/** Deliberately never surface raw errors, credentials, numbers or profile names. */
export async function readiness(online = false, read = config, verify = async (key: string) => bland(key).verify()) {
	try {
		const settings = await read();
		client(settings).profiles();
		if (!online)
			return {
				configured: true,
				provider: "not_checked",
				next: "Bland configured. Use check with online:true to verify access without dialing.",
			};
		try {
			await verify(settings.apiKey);
			return {
				configured: true,
				provider: "verified",
				next: "Local configuration valid. Bland account access verified (GET /v1/me). Credit balance, destination eligibility and call delivery not tested.",
			};
		} catch {
			return {
				configured: true,
				provider: "unavailable",
				code: "provider_unavailable",
				next: "Check Bland connectivity, account status and key permissions locally. RELAY_BLAND_API_KEY overrides config.json.",
			};
		}
	} catch (error) {
		const value = (error as NodeJS.ErrnoException | null)?.code;
		const code = typeof value === "string" && diagnostics.has(value) ? value : "config_invalid";
		return {
			configured: false,
			provider: "not_checked",
			code,
			next:
				diagnostics.get(code) ??
				"Review worker configuration locally with node setup.ts --check. Never share config.json.",
		};
	}
}
