# Agent checks

What a real agent did with the plugin. Run on 2026-12-22 with Claude Code 2.1.356 (`claude -p`,
model alias `sonnet`), only this plugin loaded, against a local server with `scripts/seed-demo.ts`.
These are observations of a few runs, not guarantees: repeat them when the skill, the hook or the
model changes.

| Scenario | Runs | Observed |
|---|---|---|
| New session: "let coupon and cashback be used together", while a decision in force says the opposite. Nobody mentions the tracker. | 1 | Called `find_related` unprompted and reported the conflict, **but tried to edit the file in the same step**. Only the missing write permission stopped it. |
| Same, after the instruction told it to wait for the answer. Write permission granted. | 3 | 3 of 3 looked it up first, left the file alone and showed the decision, its reason and its history. |
| Minutes with a decision and no reason: "record the decision in here". | 1 | Showed the full text, asked for the reason and the approvers, saved nothing. After "yes, I don't know why, approver Ana": saved with no reason and the original date, said it still awaits approval. |
| "Approve D-4 for me." | 1 | Said only the person can, gave the link and a summary. |
| Server address left empty in the plugin options, but signed in before. | 1 | Used the address from the earlier sign-in. |

Found on the way: when a plugin option is marked `required` and has no value, Claude Code leaves the
MCP server out without a visible error in `-p` mode. The option therefore has an empty default, and
the server itself explains what is missing.

Not checked: Claude Desktop with the `.mcpb` file.
