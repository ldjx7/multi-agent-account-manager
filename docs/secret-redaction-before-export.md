# Redact secrets before export, sync, and sharing

Diehao already encrypts sync and `.maam` backups. Encryption protects data in
transit and at rest, but it does not stop a secret from being copied into a
notebook note, a group message, an exported Markdown file, a screenshot, or a
support log in the first place. This note proposes a small, local preflight
that runs before those moments.

## Where it runs

- Before `.md` notebook export and before saving a reply to the notebook.
- Before sharing a group transcript or attaching a log to an issue.
- As a warning, not a silent rewrite, before sync or backup export.

## What it looks for

High-confidence patterns only: private-key blocks, bearer tokens, common API
key prefixes, password assignments, one-time codes next to their label, and
URLs with credentials embedded. Ordinary numbers, dates, order ids, and
prices must not be flagged; false alarms teach people to ignore the warning.

## What the user sees

A short list with location and type, never the secret itself:
`Notebook note "Deploy" — possible API key, line 12`. Each finding offers
three choices: replace with `[redacted]`, keep this once, or cancel the
export. Nothing leaves the device during the scan, and findings are not
written to logs.

## Safety rules

- Scan locally; never send candidate secrets to a model for classification.
- Redaction is reversible only by cancelling before export, so preview first.
- A clean scan is not a guarantee; say "no obvious secrets found", not "safe".
- Tests should use fake secrets and assert they never appear in output.

This pattern comes from offline credential-redaction work in my own tooling.
Documentation only; happy to adjust or drop it if it does not fit.
