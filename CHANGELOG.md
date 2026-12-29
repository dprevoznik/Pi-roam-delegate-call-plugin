## [0.6.0] — Beta

- Pair during setup or with `node setup.ts --chat`. Preview a single paid call and reply **Approve** in the same chat. Reissue pending approvals on upgrade.
- Choose an inquiry or notification, distinguish reported delivery from hangup, and track analysis readiness. New receipts require a provider consent flag before returning answers. Do not trust summaries as verified facts.
- Recover uncertain calls without redialing. Existing request IDs retain their original receipts; concurrent retries cannot create new authorization.
- Check shared limits with `usage`. Block future calls to a recipient across local profiles with `node suppress.ts`.
- Diagnose configuration problems with `check` and review one-time approvals with duration and estimated cost when configured.
- Reject common sensitive inputs and redact potentially sensitive results. These checks cannot detect every disclosure.
- Keep the `relay.calls` identity and existing Bland receipt paths. Upgrade in place, not alongside another copy.
- Test the unmodified source distribution in an isolated Pi Roam harness without provider credentials.

## [0.5.0]

First public release candidate for Pi Roam. Bland AI is the sole supported provider.

- Send a scoped inquiry or notification and optionally follow up in the originating Pi conversation.
- Extract typed answers, check results, stop a call, and recover uncertain dispatches without redialing.
- Local approval for a one-off destination, shared usage limits, and optional estimated spending caps.
- Browser setup, manual key fallback, and connection diagnostics that never dial.
- Existing Bland installations retain the `relay.calls` namespace and local state paths.
