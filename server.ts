import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { Calls, names } from "./contract.ts";
import { callsPlugin } from "./plugin.ts";

export function migrateSwitches(old: unknown, from: number) {
	const off = old as string[];
	// Preserve explicit restrictions when upgrading an existing workspace.
	const hidden = new Set(off);
	if (from < 4 && hidden.has("status")) {
		hidden.add("history");
		hidden.add("recover");
	}
	if (hidden.has("status") || hidden.has("history") || hidden.has("check")) hidden.add("usage");
	return [...hidden];
}
const switches = callsPlugin.thingValue(Calls, "switches", {
	...switchesValue(names),
	version: 5,
	migrate: migrateSwitches,
});
export default defineFacet((host) => {
	serveToolSwitches(host, Calls, names, switches);
});
