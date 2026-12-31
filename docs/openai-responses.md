# OpenAI API protocols

Built-in Brain and external OpenAI API members can explicitly select **Chat Completions** or **Responses** in their configuration. Existing configurations default to Chat Completions; no provider or model is switched automatically.

Enter the provider's base URL, for example `https://api.openai.com/v1`. Responses appends `/responses` and accepts an existing `/responses` or `/chat/completions` suffix without duplicating it. Model discovery continues to use `/models` on the same base path. Custom proxy prefixes and query parameters are preserved.

The Responses path supports text and image/file inputs, text SSE, and the existing desktop/MCP/Brain function-tool executor. Tool rounds replay all returned output items (including encrypted reasoning) together with each `function_call_output` associated by `call_id`. Requests use `store: false` and request `reasoning.encrypted_content`, so the selected provider must support that stateless continuation format. The tool planning loop remains non-streaming, as in the existing Chat Completions implementation.

Changing the protocol does not change the model, credentials, tool approvals, or account sessions. A compatible endpoint is still required. Responses errors, incomplete streams, and cancellation are reported rather than retried after tool execution.

Targeted checks:

```sh
npm ci
npm run build
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml responses --lib
cargo test --manifest-path src-tauri/Cargo.toml group_transport::tests --lib
```

The tests use local HTTP/SSE servers and synthetic tools. They cover both protocols, tool continuation over multiple rounds, multiple tool results, reasoning preservation, HTTP errors without replay, split UTF-8/SSE events, cancellation, legacy configurations, and attachments. They do not call a paid API or establish live-model compatibility.

Protocol references: [migration](https://developers.openai.com/api/docs/guides/migrate-to-responses), [function calling](https://developers.openai.com/api/docs/guides/function-calling), and [streaming](https://developers.openai.com/api/docs/guides/streaming-responses).
