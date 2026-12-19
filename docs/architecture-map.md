# Architecture map

A quick map for new contributors, so a change lands in the right layer.

| Layer | Where | What lives there |
| --- | --- | --- |
| Frontend | `src/main.ts`, `src/styles.css`, `src/locales/`, `src/i18n.ts` | Whole UI, group chat screens, settings, translations |
| Rust backend | `src-tauri/src/` | Protocols (`protocol_*.rs`), session manager, group chat/execution, cloud sync, storage (SQLite), platform glue |
| Native plugin | `src-tauri/plugins/account-session/` | Per-account WebViews: Kotlin (Android), Swift (iOS), Rust bridge |
| Browser extension | `browser-extension/` | Companion extension |
| Sync/relay | `sync-server/`, `sync-server-cf/`, `relay-worker/` | Optional sync and relay services |
| Go helper | `src-tauri/mobile-sing-box/main.go` | Small Go sidecar used on mobile |

## Rules of thumb

- UI text goes through the locale dictionaries in `src/locales/`; backend
  group messages should be translated before they reach the UI.
- Anything touching account WebViews or cookies belongs in the native
  plugin, per platform. Shared logic belongs in Rust, not duplicated in
  Kotlin/Swift.
- External tools should talk to the app through its MCP bridge or exported
  files, never through account sessions.
