# Approve one new destination

On the worker, as the account running delegate-call, run `node approval.ts` from the plugin directory in a trusted private terminal. **Do this yourself**, not through an agent. Enter the exact installed profile name, the independently verified E.164 number (for example `+12025550101`), and a single-line task including limits and fallback. Leave out secrets, braces and payment details.

The CLI takes no command-line arguments or credentials. It rejects common credential and payment patterns, but cannot recognize every secret in free text. Never enter sensitive data. One-off approvals do not authorize structured extraction; omit extraction fields entirely.

Review the proposed paid call and type `approve` to confirm. Copy the printed JSON to the agent for one dispatch, including the generated `requestId`. Any change, even to whitespace, invalidates the match. The CLI itself places no call and never edits profiles or allowlists.

The permission expires after five minutes and is consumed before the provider request, even if that request fails. Check provider history before considering a new approval after an uncertain outcome. Expiry does not hang up an active call.

`~/.local/state/relay-calls/approvals/` (0700) contains empty private files (0600) named by a SHA-256 digest of the four fields. File modification time starts the expiry clock. Unused expired files may remain; removal revokes pending grants. The terminal and agent conversation show the actual inputs. This is a local trust boundary, not protection against processes or agents with shell or write access as the worker user.
