# Third-party license inventory for releases

Diehao is Apache-2.0 and ships desktop and mobile installers built from many
TypeScript, Rust, and platform dependencies. A generated license inventory
protects the project, reassures redistributors, and makes future audits boring
instead of urgent.

## What to generate

- A machine-readable list per release: package, version, license, source URL.
- A human-readable `THIRD-PARTY-NOTICES` file shipped with installers.
- A short summary in release notes: counts by license family.

## How

Generate from lockfiles, not by hand: npm metadata for the frontend and
`cargo metadata` for Rust, merged into one report. Tools in the spirit of
pip-licenses show the pattern: read installed package metadata, emit a table,
fail loudly on unknown licenses. Unknown or copyleft entries get a human
review before release; permissive entries pass automatically.

## Rules worth stating

- Keep upstream copyright and license notices intact.
- Do not use upstream names or logos to promote a fork.
- A dependency without a clear license is a release blocker, not a detail.
- Regenerate on every release; a stale inventory is worse than none because
  it looks authoritative.

## CI shape

A job on release tags generates the inventory as an artifact and fails if a
new dependency has an unknown license. No network calls beyond package
registries already used by the build.

Documentation only; happy to help wire the generator if this is welcome.
