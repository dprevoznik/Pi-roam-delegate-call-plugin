# Approve one new destination

## Chat approval (optional)

**Pair once per private OS home.** After Bland setup, ask in a private Pi chat: “Show my Delegate Call pairing fingerprint.” The agent uses `check({pairChat:true})`. Run `node setup.ts --chat` yourself in the plugin folder, paste the fingerprint from that request and confirm. Pair only your own account in a trusted session. The fingerprint is a stable hash of a Pi person ID, not a password or proof of identity. Never accept one from a third party. Run the same command to disable pairing. New installations can pair during setup. Check `check({})` for `chatApproval: "paired"`. A typo or a different Pi account can produce `mismatch`; disable and re-pair using your own current fingerprint. `unavailable` means the direct sender or private pairing could not be verified. A replacement pairing requires a new preview.

**For each new destination:** Ask Pi for the call. Check the exact number, profile and task in the paid-call preview. Reply **Approve** in that conversation within five minutes of preview generation. No need to copy a request ID, repeat the number or leave chat. Reply **Decline** or **No** to decline. For changes, ask for a new preview instead. Use a single line of plain text without Markdown or sensitive information. The phone number and task will appear in chat and tool history.

The plugin checks Pi's recorded human author, the immediately preceding assistant preview, and the pending profile, number, task, request ID, purpose, effective duration, outbound routing and configured rate. Do not change the calling profile between proposal and confirmation. A new preview replaces the old one. Intervening inputs, missing recent history, expiry or worker reload can require a fresh preview. Approval is consumed before dialing, not saved to the allowlist. No structured extraction on one-time calls. If the result is uncertain, recover the original request; do not approve another attempt blindly.

## Terminal fallback (no pairing required)

On the worker, as the account running delegate-call, run `node approval.ts` from the plugin directory in a trusted private terminal. **Do this yourself**, not through an agent. Enter the exact installed profile name, the independently verified E.164 number (for example `+12025550101`), and a single-line task including limits and fallback. Leave out secrets, braces and payment details.

The CLI takes no command-line arguments or credentials. It rejects common credential and payment patterns, but cannot recognize every secret in free text. Never enter sensitive data. One-off approvals do not authorize structured extraction; omit extraction fields entirely.

Review the proposed paid call and type `approve` to confirm. Copy the printed JSON to the agent for one dispatch, including the generated `requestId`. Any change, even to whitespace, invalidates the match. The CLI itself places no call and never edits profiles or allowlists.

The permission expires after five minutes and is consumed before the provider request, even if that request fails. Check provider history before considering a new approval after an uncertain outcome. Expiry does not hang up an active call.

`~/.local/state/relay-calls/approvals/` (0700) contains empty private files (0600) named by a SHA-256 digest of the dispatch inputs and effective call settings. File modification time starts the expiry clock. Unused expired files may remain; removal revokes pending grants. The terminal and agent conversation show the actual inputs. This is a local trust boundary, not protection against processes or agents with shell or write access as the worker user.
