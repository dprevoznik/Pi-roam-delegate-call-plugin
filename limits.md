# Local Bland call limits

All profiles sharing a home directory share one reservation ledger. Use a single top-level `limits` object alongside `provider` and `profiles` in `~/.config/relay-calls/config.json`. It applies to **all** Bland profiles on that worker. Omitted settings use these defaults:

| Setting | Default |
| --- | ---: |
| `maxCallsPerHour` | 5 |
| `maxCallsPerDay` | 20 |
| `maxMinutesPerDay` | 30 |
| `maxMinutesPerMonth` | 120 |

Settings are positive whole numbers. Optional cost checks require `centsPerMinute` and at least one of `maxCentsPerDay` or `maxCentsPerMonth`. For example, at 12 cents/minute, a 300-cent daily cap allows 25 reserved minutes. The current rate applies to **all** minutes in the window, even after a rate change. Cost checks are off by default. These are estimates, not billing guarantees: actual rates, rounding, fees, taxes and other provider usage can differ. Configure independent provider-side spending controls.

Windows are fixed UTC calendar hours, days and months based on the machine clock, not rolling periods. Before dispatch, the plugin reserves one attempt and the full requested maximum in whole minutes in the starting window. A call spanning midnight is not split. Reservations are not refunded for shorter calls, cancellations, failures or uncertain outcomes. A denied reservation consumes no quota, but a one-time destination approval will have been consumed.

`~/.local/state/relay-calls/limits.sqlite` stores a hashed reservation key, UTC hour and minutes indefinitely. SQLite serializes local writers; lock timeouts or database errors block dispatch. Use a trusted local filesystem and accurate clock. Deleting or replacing state, changing the clock, using another home or machine, or calling outside this dispatch path can bypass these checks. They do not enforce account-wide limits.


Ask Pi to run `usage({})` for `callsToday`, `minutesToday`, `minutesMonth`, `remainingMinutesToday` and `remainingMinutesMonth`. The remaining numbers consider their respective minute caps only; hourly, call-count, estimated cost, opt-out and provider limits can still prevent a call. A separate rolling 60-second cooldown applies to each destination across all profiles in this home. No local control applies to calls made directly through other accounts or machines.
