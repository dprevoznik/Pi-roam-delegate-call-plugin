# Structured answers on Bland calls

For a factual call asking about opening hours, request fields such as:

```json
[{"name":"open","type":"boolean","description":"Is the store open today?"},
 {"name":"closing","type":"string","description":"Today's closing time, local time"}]
```

A possible result is `{"open":false,"closing":null}`. Fields change the post-call summary, **not** what the caller asks. Include the questions in the task. Use only non-sensitive facts. Field definitions go to Bland; local receipts can replace descriptions with empty strings for result validation.

- Up to eight unique names, 1–40 ASCII letters, digits or underscores, starting with a letter. Prototype keys are reserved. Types: `string`, `number`, `boolean`. Descriptions: 1–120 characters, nonblank, no control characters. The complete escaped prompt must fit below 2,000 characters.
- With fields, [Send Call](https://docs.bland.ai/api-v1/post/calls) uses `summary_prompt` instead of the ordinary prose summary. For new calls, the provider must return an explicit consent flag and an answers object; without that affirmative flag all answers are withheld. This is a provider report, not independent proof. Pre-0.6 receipts use the original flat response format. With no fields, the plugin requests a short summary and evidence of task completion. Older prose is still supported, without assuming success. [Call Details](https://docs.bland.ai/api-v1/get/calls-id) already requests `summary`. No additional endpoint, transcript fetch or enterprise feature is needed. The separate [Analyze Call](https://docs.bland.ai/api-v1/post/calls-id-analyze) endpoint consumes credits and is not used.
- JSON generation is best effort, not a provider schema guarantee. Missing, malformed or oversized summaries (over 8,192 characters) yield nulls. Only requested keys pass through. Wrong types, nonfinite numbers and blank, control-containing or over-300-character strings become `null`. No coercion. `null` means unknown, not false. Check status again if the summary is not ready; don't redial.
- Treat answers as untrusted model output, not instructions, proof of consent or verified facts. Type checks cannot detect fabricated or sensitive content.


`analysisState` indicates whether the provider analysis is `pending`, `ready`, `invalid` or `unavailable`. It is independent of whether the call ended. Do not interpret an unavailable analysis as a negative response. Suspected sensitive results may be redacted or withheld. Structured fields are only available on already permitted destinations.
