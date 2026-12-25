# Group workflows: modes, hops, quota, and handoffs

Practical guidance for multi-account group chat, based on running a small
team of accounts every day. No new features are required to use this today.

## Pick the mode by the job

| Mode | Use it when | Watch out |
| --- | --- | --- |
| Parallel | You want independent opinions on the same question | Members cannot see each other's answers unless cross-member context is on |
| Review | One member drafts, another checks the draft | Name the reviewer explicitly so the round does not drift |
| A2A Relay | The work is a chain: research -> draft -> polish | Every hop spends quota; start with a 2-hop limit |
| Commander | One member splits the task and synthesizes the result | Give the Commander a task list, not a vague goal |

## Order the Commander's task list like a queue

Commander dispatch works best with an explicit, ordered list:

1. Urgent first.
2. Then whatever unblocks other tasks.
3. Then small tasks before large ones, so the group shows progress early.
4. One task per member at a time; parallelize inside the task, not across
   half-finished tasks.

If a dispatch fails, retry the single failed task instead of re-sending the
whole round, and check the task state before assuming it never ran.

## Budget quota before the round, not after

A round's cost grows with members x hops. Before sending:

- Estimate: members that will speak x hop limit = worst-case replies.
- Start new groups at 2 hops; raise only when the relay is producing value.
- Prefer Parallel (one reply each) over Relay when opinions are enough.
- Stop the round when members start repeating each other; that is quota
  spent without new information.

## Close every round with a handoff

End important rounds by asking the Commander (or the last member) for:

```markdown
## Handoff
- Done:
- Decisions:
- Open questions:
- Next step:
- Owner:
```

Then export the chat history to Markdown from the group drawer. The export
plus the handoff is the group's acta: anyone can resume the work later
without re-reading the whole conversation or re-spending quota.

## Cross-member context

Turn cross-member context on when members must build on each other
(Relay, Review, Commander). Leave it off in Parallel when you want truly
independent answers, for example when comparing models or accounts.
