# External hand + cold audit over MCP

Diehao already ships a bidirectional MCP bridge, a global notebook, and
zero-knowledge encrypted sync. This guide adds a working pattern on top of
those pieces, borrowed from running multi-agent mission queues: an
**external hand** that does the work, and a **cold auditor** — a different
member who did not produce the result — who verifies it before anyone
calls it done.

It needs no new feature. It uses group modes, the notebook, and any
external MCP server you already trust.

## Roles

- **Commander** — splits the job into small assignments (*encargos*),
  each with a clear done condition.
- **Producer** — one member (account, API/CLI member, or external MCP
  tool) claims an assignment and produces the result plus evidence.
- **Cold auditor** — a different member who only reads the assignment,
  the result, and the evidence, then passes or fails it. The producer
  never approves their own work.

## Assignment template (save it in the Global Notebook)

```markdown
## Assignment: <short title>
- Owner: <member>          - Auditor: <different member>
- Done when: <objective, checkable condition>
- Out of scope: <what not to touch>
- Evidence required: <file/link/log + SHA-256 when it is a file>
- Status: pending | claimed | submitted | verified | blocked
- Heartbeat: <last sign of life, so a stuck claim is visible>
```

Claiming matters: only one producer works an assignment at a time, and a
stale heartbeat means the claim can be reassigned instead of waiting
forever — the classic failure of group dispatch.

## Flow

1. Commander writes assignments in the notebook and dispatches with
   **Commander** mode, low hop limit (2 hops is usually enough).
2. Producer claims one assignment, works it, and submits result +
   evidence. "Done" without evidence is not done.
3. Auditor checks in **Review** mode: does the evidence match the done
   condition? Recompute the hash, open the link, rerun the check.
4. Only a verified assignment closes. Blocked ones say the exact
   blocker, coded if you like (`B-*`), instead of going silent.

## External MCP hand, safely

When the producer is an external MCP server (Brain → MCP Tools):

- Prefer **read-only** tools for auditing. Check the server's tool
  annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`,
  `openWorldHint`) and treat undeclared tools as destructive.
- Keep the hand **optional**: the group must still work if the external
  server is off. Local notebook + members first, external hand second.
- Scope filesystem servers to the smallest folder that works, never
  your whole home directory.
- Secrets never go in assignments, notebook notes, or prompts. Refer to
  a secret by name; let the tool read it from its own store.
- Keep approval tiers on for shell and file writes, and know the
  emergency stop (`Cmd/Ctrl+Shift+Esc`) before a long run.

## Why this helps

Group chat is great at producing; it is weak at proving. Separating
producer from auditor, requiring evidence, and making claims visible
turns a lively group into a team whose "done" you can trust — without
burning quota on members reassuring each other.
