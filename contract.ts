import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { callsPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";
export const names = ["check", "profiles", "dispatch", "status", "cancel", "history", "recover", "usage"] as const;
export const Calls = callsPlugin.thing("tools", { ...toolSwitches(names, "delegate-call"), version: 5 });
