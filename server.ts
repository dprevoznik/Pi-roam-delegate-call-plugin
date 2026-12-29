import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { Calls, names } from "./contract.ts";
import { callsPlugin } from "./plugin.ts";

const switches = callsPlugin.thingValue(Calls, "switches", {
	...switchesValue(names),
	version: 4,
	migrate: (old) => {
		const off = old as string[];
		return off.includes("status") ? [...off, "history", "recover"] : off;
	},
});
export default defineFacet((host) => {
	serveToolSwitches(host, Calls, names, switches);
});
