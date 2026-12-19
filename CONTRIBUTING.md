# Contributing

Thanks for helping improve Diehao. Small, focused pull requests are the easiest to review and merge.

## Ground rules

- **One topic per pull request.** Language changes, features, and fixes go in separate PRs.
- **Translations:** keep the same keys and order as `src/locales/en.ts`, keep placeholders (`{name}`, `{count}`, …) exactly as they are, and do not translate routing tokens such as `@all`. New languages need an `es -> en -> source` style fallback so a missing key never breaks startup.
- **Never include secrets** in issues, PRs, screenshots, or logs: no passwords, TOTP/SMS codes, cookies, or tokens.
- Describe what you changed, why, and how you checked it. Screenshots help for UI changes.

## Development

```bash
npm install
npm run dev        # web UI
npm run tauri dev  # desktop app
npm run build      # typecheck + production build
```

## Reporting bugs

Use the bug-report template and include your platform, app version, steps to reproduce, and what you expected. For sign-in problems, check the [FAQ](docs/faq.md) first.

## Security

Please do not open public issues for security problems. See [SECURITY.md](SECURITY.md).
