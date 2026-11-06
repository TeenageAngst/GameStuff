# Design: Subagent Context-Isolation Rule

Date: 2026-11-06
Status: awaiting approval

## Intent

Keep the main session's context small by routing read-heavy, output-heavy work
into subagents. Measured motivation: one subagent session accumulated
1.92M cumulative input tokens (two ~20k tool outputs retained and re-sent);
a typical session grows to ~43k tokens by call 30; LM Studio has no prompt
caching, so every retained token is re-processed on every call.

## Goals

- A standing, config-level rule that fires without the user prompting for it.
- Complements existing instruction #7 (implementation delegation): that rule
  governs *who implements*; this one governs *where context gets born*.

## Non-goals

- No changes to agent roles, models, or the delegation graph.
- Project scope only — not added to the global config.
- Not a hard block on in-context reads: it is a judgment rule with concrete
  thresholds, plus one explicit exception.

## Approaches considered

1. **Broad trigger** — any read-heavy work not acted on immediately goes to a
   subagent. Rejected: over-dispatches; each subagent carries its own ~9k
   token baseline, so quick lookups would cost more isolated than in-context.
2. **Narrow trigger with thresholds — chosen.** Dispatch when a single output
   is expected to exceed ~3k tokens, or the task reads more than 3 files.
   Thresholds set by the user (relaxed from the initial ~5k proposal).
3. **Do nothing** — rely on existing instruction #7. Rejected: that rule says
   nothing about exploration, which is exactly the path that produced the
   1.9M-token session.

## Decisions (user's)

- Trigger: expected single output > ~3,000 tokens (~12 KB of text), **or**
  more than 3 files read in a task.
- Exception: reading a file you intend to edit in the same turn stays in the
  main context.
- Return contract: conclusions + specific `file:line` references only; large
  raw tool output is not copied into the main conversation.
- Placement: new final entry in `instructions` in `D:\GameStuff\opencode.json`.

## Instruction text (to be added)

> Context isolation: keep the main conversation lean. Delegate read-heavy
> work to a subagent when a single tool output is expected to exceed
> ~3,000 tokens (~12 KB of text), or when a task requires reading more than
> 3 files (codebase greps, multi-file investigations, exploring unfamiliar
> areas). Use the lightest subagent that fits — explore for read-only
> lookups. Bring only conclusions back into the main context, with specific
> file:line references; do not copy large raw tool output into the main
> conversation. Exception: reading a file you intend to edit in the same
> turn stays in the main context.

Cost: ~150 tokens added to the fixed per-call baseline.

## Left to the builder

- Append the instruction as the final `instructions` entry in
  `D:\GameStuff\opencode.json`; no other config changes.
- Validate the JSON after editing.
