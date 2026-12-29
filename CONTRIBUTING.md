# Contributing

Use a separate development checkout with Node 26.15.1 or newer. No provider account is needed.

```sh
npm ci --ignore-scripts
npm run format
npm run check
npm test
```

Keep the agent interface small. Include tests for failure, cancellation and duplicate dispatch where applicable. Use synthetic data, reserved fictional numbers and mocked network requests only. Do not attach real logs, screenshots containing phone numbers, device codes, credentials, or calls to issues or pull requests. See [security guidance](SECURITY.md) for private reports.

See the [beta acceptance checklist](RELEASE.md) before publishing or conducting any live tests.
