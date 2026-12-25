# Fragment memory and verification

Loading a whole notebook into every round is slow and expensive.
This guide describes the fragment pattern: small, searchable pieces
of memory, loaded only when relevant, plus a verification habit
that keeps the team honest.

## Memory in fragments

- Split long notes into small fragments with a clear title each:
  one decision, one fact, one procedure per fragment.
- Tag fragments by project, member, and date.
- Search fragments by keywords before a round and load only the
  few that match. The rest stays on disk, not in the prompt.
- Keep a short index: title, one-line summary, link. The index is
  cheap to load; the fragments are loaded on demand.

This is the same idea as a farm notebook: you do not carry the
whole archive to the field, you carry the page for today's plot.

## Hard rules worth writing down

Every team accumulates rules that must never be relearned the hard
way. Keep them in one short, canonical list, for example:

- Producer never approves their own work.
- Consequential actions (spending, deleting, publishing) need an
  explicit human OK, per item.
- Secrets never go into notes, chats, or repositories.
- A negative search result is verified twice before claiming
  something does not exist.

When rules conflict, the canonical list wins and the conflict is
fixed in writing the same day.

## Verification checklist before saying "done"

1. Re-read the result where it should now live.
2. Cite the identifier: link, file, commit, or message id.
3. Separate facts, assumptions, and unknowns in the report.
4. State the honest status: completed, design/report, ready for
   human testing, or blocked with the exact blocker.
5. Note what was not verified, plainly.

## Keeping memory lean

Review the index regularly. Merge duplicates, archive what is
finished, and delete nothing that is the only copy of something
important without a verified backup first.
