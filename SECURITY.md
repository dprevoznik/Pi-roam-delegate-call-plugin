# Security

Use a dedicated, trusted OS account. A local agent with shell access can read user-owned files and modify local approval or spending controls. This plugin is not designed for tenants who do not trust one another. Do not share a worker across trust boundaries. Keep the source separate from the configuration and state directories. The provider also processes call data; review its retention settings and applicable consent requirements.

If a key leaks, revoke it immediately in Bland's dashboard, check billing and call history, and replace local credentials. Disconnecting the plugin is not revocation.

For suspected vulnerabilities, use GitHub's private **Report a vulnerability** option if enabled. Otherwise request a private reporting channel from the maintainer without posting the finding publicly. Send only a minimal synthetic reproduction and affected version. Never include personal information, provider credentials, transcripts, or live call IDs.

**Access scope:** receipts are per worker OS account and profile, not per chat. Any conversation with the relevant tools and access to that profile may list calls, retrieve answers or cancel calls, including calls made under a one-time grant. Only the completion notice is conversation-specific. Disable the tools in untrusted workspaces and use separate OS accounts for isolation. Disconnect removes chat pairing but not local history, rate reservations or terminal grants. Before handing a machine to someone else, revoke provider access and use a fresh OS account.

**Chat approvals:** Off until paired. Protect `~/.config/relay-calls/chat-approver` (mode 0600). The paired person can approve new destinations across profiles on this worker. Only pair in a trusted private session: a substituted fingerprint could enroll someone else. The worker checks Pi author metadata, not model assertions or text resembling sender tags. Pending previews live in worker memory. This is not isolation against a compromised host, plugin, or coding agent with shell access. Allowlisted numbers retain their existing policy.
