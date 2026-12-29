import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { Calls, names } from "./contract.ts";
import { messages } from "./messages.ts";
export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	switchesPage(self, Calls, {
		makeRow: CheckRow,
		title: messages.message("title"),
		icon: Handset,
		switches: names,
		note: messages.message("note"),
		hiddenLine: messages.message("hidden"),
		labels: {
			check: { label: messages.message("check") },
			profiles: { label: messages.message("profiles") },
			dispatch: { label: messages.message("dispatch") },
			usage: { label: messages.message("usage") },
			history: { label: messages.message("history") },
			recover: { label: messages.message("recover") },
			cancel: { label: messages.message("cancel") },
			status: { label: messages.message("status") },
		},
	});
});
function Handset() {
	return (
		<svg
			aria-hidden="true"
			width="1em"
			height="1em"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
			strokeLinejoin="round"
		>
			<path d="M4 3h4l2 5-3 2a17 17 0 0 0 7 7l2-3 5 2v4q0 2-3 1A20 20 0 0 1 3 6Q2 3 4 3Z" />
		</svg>
	);
}
