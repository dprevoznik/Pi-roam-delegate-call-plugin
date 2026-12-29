# Security

Use a dedicated, trusted OS account. A local agent with shell access can read user-owned files and modify local approval or spending controls. This plugin is not designed for tenants who do not trust one another. Do not share a worker across trust boundaries. Keep the source separate from the configuration and state directories. The provider also processes call data; review its retention settings and applicable consent requirements.

If a key leaks, revoke it immediately in Bland's dashboard, check billing and call history, and replace local credentials. Disconnecting the plugin is not revocation.

For suspected vulnerabilities, use GitHub's private **Report a vulnerability** option if enabled. Otherwise request a private reporting channel from the maintainer without posting the finding publicly. Send only a minimal synthetic reproduction and affected version. Never include personal information, provider credentials, transcripts, or live call IDs.

**Access scope:** receipts are per worker OS account and profile, not per chat. Any conversation with the relevant tools and access to that profile may list calls, retrieve answers or cancel calls, including calls made under a one-time grant. Only the completion notice is conversation-specific. Disable the tools in untrusted workspaces and use separate OS accounts for isolation. Disconnect removes pairing and unused terminal grants. It retains local receipts, rate reservations and recipient blocks. Before handing a machine to someone else, revoke provider access and use a fresh OS account.

**Chat approvals:** Off until paired. Protect `~/.config/relay-calls/chat-approver` (mode 0600). The paired person can approve new destinations across all profiles and workers sharing this OS home. Only pair in a trusted private session: a substituted fingerprint could enroll someone else. The worker checks Pi author metadata, not model assertions or text resembling sender tags. Pending previews live in worker memory. This is not isolation against a compromised host, plugin, or coding agent with shell access. Allowlisted numbers retain their existing policy.


**Recipient protection:** Local opt-outs and cooldowns use hashed numbers in `~/.local/state/relay-calls/recipients/`. Hashes do not anonymize phone numbers. Protect the entire state directory. Record explicit opt-outs manually with `node suppress.ts` on every relevant machine. There is no tool to remove a block. Do not delete state to circumvent controls. A recipient's refusal must be honored even if the call summary is delayed or incomplete.

**Approval and billing:** One-time approvals bind the profile, number, task, ID, purpose, routing, rounded duration and configured rate. The chat check requires a direct person-attributed input and matching previous preview in the same conversation. This does not authenticate the phone recipient or prove legal authorization. Use only trusted accounts and machines. Never have a coding agent operate setup, approval, suppression or pairing prompts. Approvers and other conversation viewers can see preview content. Keep checks and approvals private. Local limits are not a provider billing cap.
