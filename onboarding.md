# Connect Bland without placing a call

Use a private terminal in the plugin directory on the worker, as the account that runs Pi. Never put API keys, approval links or sign-in codes in chat.

1. Run `node setup.ts` (or `node setup.ts --bland`). Enter your own phone number with `+` and country code, digits only after the `+`. The new `personal` profile permits calls only to that number.
2. Open the displayed `https://app.bland.ai` link and confirm the code before approving. Review any plan or billing terms. If browser sign-in returns HTTP 403, setup automatically offers a hidden key prompt. Get a key from Bland **Settings → API Keys** and paste it only at that prompt, or press Enter to cancel. `node setup.ts --key` skips browser sign-in. Both login methods verify the account before saving. The key may have broader permissions than the plugin. Optional: ask Pi in your own private chat for the Delegate Call pairing fingerprint. Paste that value into the trusted setup prompt, confirm pairing and check that Pi reports `chatApproval: "paired"`. Enter skips pairing. [Pair or disable later](approval.md).
3. Run `node setup.ts --check`. This validates the configuration and verifies access to Bland with `GET /v1/me`. It exits nonzero if verification fails. It does not dial, test delivery, check credit balance or confirm destination eligibility.

Setup writes the key in plaintext to `~/.config/relay-calls/config.json` (file mode `600`, directory `700`). It refuses to overwrite an existing file. `RELAY_BLAND_API_KEY` takes precedence over a stored Bland key; if set, use an existing manually configured profile or unset it before interactive setup. Run checks with the same environment as the worker.

If approval expires, restart setup. If you approved but setup failed, review Bland’s API keys for unused credentials before retrying. For failed checks, inspect local configuration, file permissions, connectivity and account status. Do not share the config file.

## Repair and disconnect

`check` returns a sanitized diagnostic `code` on failure. `config_missing` means setup is needed. For `config_unreadable` check permissions. For `config_json`, `config_provider`, `config_profiles`, `config_limits` or `config_key`, privately back up and repair the indicated configuration locally; never post its contents. For `provider_unavailable`, check the network, Bland account status and key permissions. If a malformed file prevents disconnect, move that file to a private backup outside the plugin, then disconnect to clear local approvals. Revoke old credentials before reconfiguring.

**Check for active calls and stop them first.** `node setup.ts --disconnect` asks before removing the local Bland configuration, including custom profiles, pairing and unused terminal grants. It does not stop a call and the plugin cannot cancel or monitor it after disconnect. Revoke keys separately in Bland, clear any worker environment key and review billing. Disconnect does not cancel a plan.

Local receipts, duplicate prevention, recipient opt-outs and usage limits remain. See [access scope](SECURITY.md) before sharing a worker.
