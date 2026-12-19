# Continuity, handoffs, and the live queue

A group of agents is only as good as its memory between sessions.
This guide distills a pattern we use daily with a multi-agent team:
continuity files, a live queue, and honest state reporting. It fits
Diehao's group chat and global notebook as they are today; nothing
here needs new code to start using it.

## The continuity file (read first, update last)

Keep one short note per group (or per project) in the notebook:

- **State:** what is done, with evidence links.
- **In progress:** who claimed what, and since when.
- **Blocked:** the exact blocker and whose decision unblocks it.
- **Next:** the single next step, not a wish list.

Rule: whoever finishes a round updates the note before closing.
Whoever starts reads it before asking the human to repeat context.
If the note and reality disagree, reality wins and the note is fixed.

## The live queue

Keep pending work in one visible list, ordered by usefulness:

1. Urgent work first.
2. Paused work that is ready again before new work.
3. Work that unblocks two or more other tasks, even if it is big.
4. Easy tasks before hard ones (small, medium, large).
5. First in, first out as the tie-breaker.

One task in progress per member. Claiming a task is writing your name
next to it; finishing is attaching evidence, not saying "done".

## Anti-false-record rule

Never claim a task is saved, sent, or completed without re-reading
the place where it should now exist and citing its identifier
(file, link, commit, or message id). An announcement is not an
execution. If something was only designed or researched, label it
as design or research, not as completed.

## Pruning

When completed items pile up, archive them out of the live list in
dated batches and keep the archive. A short live queue is fast to
load, fast to read, and honest about what is actually pending.
Never prune pending, in-progress, paused, or blocked items.

## Handoff template

```text
## Handoff — <group/project> — <date>
Done (with evidence): ...
In progress (owner, since): ...
Blocked (exact blocker, decision needed): ...
Next single step: ...
Do not redo: ...
```
