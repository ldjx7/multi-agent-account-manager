# Building from source

This project is a Tauri 2 app: a TypeScript/Vite frontend in `src/`, a Rust
backend in `src-tauri/src/`, and a native account-session plugin in
`src-tauri/plugins/account-session/` (Kotlin on Android, Swift on iOS).
A small Go helper already lives in `src-tauri/mobile-sing-box/`.

## Prerequisites

- Node.js 22 and npm
- Rust stable (1.85+) with the targets you want to build
- Android: Android SDK + NDK and a JDK, for the Android build
- iOS/macOS: macOS with Xcode
- Windows: WebView2 runtime for running the built app

## Desktop

```bash
npm ci
npm run tauri -- build --ci
```

For development: `npm run tauri -- dev` (Vite serves on port 1420).

## Android

The release workflow (`.github/workflows/release.yml`) builds Android in CI
and can also be started manually with `workflow_dispatch`, choosing a
`release` or `debug` variant. Locally, use the Tauri Android commands after
installing the SDK/NDK and initializing the Android project.

## Notes for fork builders

- The optional private extension overlay in the release workflow is skipped
  automatically when its secrets are not configured; a plain fork builds the
  open-source app without it.
- Version lives in three places and must stay in sync: `package.json`,
  `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json`.
- Before opening a PR, run `npx tsc --noEmit` so type errors are caught
  early.
