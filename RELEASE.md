# 0.6.0 beta acceptance checklist

Scope: a trusted, single-user Linux installation. Test on Node 26.15.1 and Pi Roam 1.12.0. No claim of legal compliance, general availability or reliable message delivery follows from the automated suite.

## Reviewer: offline checks

1. Review the exact commit and `git diff` from the previous release. In a fresh checkout, run `npm ci --ignore-scripts`, `npm run check`, and `npm test`. The unmodified distribution smoke test isolates the home and does not use provider credentials.
2. Compare `plugin.json`, package and lockfile versions. Check all new source, tests and documentation are in the archive. Use `git archive --format=tar.gz --prefix=delegate-call-0.6.0/ HEAD > delegate-call-0.6.0.tar.gz` and publish a SHA-256 checksum **for that artifact**, separately from GitHub-generated archives.
3. On a private test installation, upgrade in place after calls and monitors have finished. Confirm tool restrictions, pairing and receipts. Check `usage` and `check` without dialing. Old one-time proposals must be reissued. Never mix versions on workers sharing a home. Do not roll back by deleting state.

## Operator: live acceptance before wider distribution

**Not part of CI.** Get explicit authorization per paid call; use only consenting test participants and approved numbers. Honor local requirements, provider rules and cooldowns. Use a different request ID for each independently authorized scenario. No emergency, third-party wrong-number or unsolicited calls. Never retry ambiguity. Use synthetic tasks. Do not publish numbers, IDs, approval fingerprints, chat logs, provider payloads or recordings.

| Scenario | Pass criterion |
| --- | --- |
| New destination | Preview matches effective terms. Decline places zero calls. A fresh approval permits one. |
| Notification | Participant confirms receipt; AI disclosure, transcription notice and permission precede the message. Compare actual delivery to `outcome`. |
| Friendly interruption | Pause through laughter; resume only with continuing permission. Never report unacknowledged delivery as success. |
| Inquiry and typed answers | Ask only authorized questions. Compare explicit responses to `answers` and `analysisState`; missing data is not a negative reply. |
| Refusal or simulated wrong recipient | End promptly, disclose no message or answers. Honor opt-outs manually across installations. |
| Voicemail / no answer | No message, SMS or retry. Verify provider handling, local receipt and notification. |
| Stop / delayed analysis | Verify actual stop in provider history. Check status without redialing. Distinguish call termination from task completion. |

Record only the build ID, scenario, pass/fail and sanitized observations in a private review. Resolve failures, obtain independent code review and verify hosted checks before merging. Rebuild from the reviewed merge commit before tagging. Keep the beta designation until external onboarding and live acceptance pass.
