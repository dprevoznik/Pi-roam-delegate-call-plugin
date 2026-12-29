import { bland } from "./bland.ts";
import { client, config } from "./calls.ts";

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
				next: "Bland access verified. Credit balance, destination eligibility and call delivery not tested.",
			};
		} catch {
			return {
				configured: true,
				provider: "unavailable",
				next: "Check Bland connectivity and key permissions locally.",
			};
		}
	} catch {
		return {
			configured: false,
			provider: "not_checked",
			next: "Run node setup.ts in the plugin folder for Bland browser sign-in, or review existing config locally. Never paste credentials into chat.",
		};
	}
}
