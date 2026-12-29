# Connect Bland without placing a call

Use a private terminal in the plugin directory on the worker, as the account that runs Pi. Never put API keys, approval links or sign-in codes in chat.

1. Run `node setup.ts` (or `node setup.ts --bland`). Enter your own phone number with `+` and country code, digits only after the `+`. The new `personal` profile permits calls only to that number.
2. Open the displayed `https://app.bland.ai` link and confirm the code before approving. Review any plan or billing terms. If browser sign-in returns HTTP 403, setup automatically offers a hidden key prompt. Get a key from Bland **Settings → API Keys** and paste it only at that prompt, or press Enter to cancel. `node setup.ts --key` skips browser sign-in. Manual keys are verified before saving.
3. Run `node setup.ts --check`. This validates the configuration and verifies access to Bland with `GET /v1/me`. It exits nonzero if verification fails. It does not dial, test delivery, check credit balance or confirm destination eligibility.

Setup writes the key in plaintext to `~/.config/relay-calls/config.json` (file mode `600`, directory `700`). It refuses to overwrite an existing file. `RELAY_BLAND_API_KEY` takes precedence over a stored Bland key; if set, use an existing manually configured profile or unset it before interactive setup. Run checks with the same environment as the worker.

If approval expires, restart setup. If you approved but setup failed, review Bland’s API keys for unused credentials before retrying. For failed checks, inspect local configuration, file permissions, connectivity and account status. Do not share the config file.

`node setup.ts --disconnect` asks before deleting the entire local Bland configuration, including custom profiles. Revoke keys separately in Bland, clear any worker environment key and review billing; disconnect does not cancel a plan.

Disconnect leaves local history, duplicate prevention and usage limits intact. Unused one-time approvals can still match after reconnecting under the same profile until the five-minute expiry. Remove unconsumed grants from `~/.local/state/relay-calls/approvals/` to revoke them without erasing call receipts. See [access scope](SECURITY.md) before sharing a worker.
