# An approved plan's chain is filed in one call

INF-7341's plan, part 1, which the captain approved with the words "this should be baked into the infinitary app logic, not written as direction".
Before it, the first mate filed an approved plan's pieces one create_task at a time and linked each step by hand, so a missed link or a wait on the wrong moment rested on the model following a sentence.

What the first mate is now told:

- `update_task start_plan` replaces `start_steps`: on an approved plan's key it files every part and step the plan card declared, with each link, in one write, and answers each key and when it starts; a second call files nothing new.
- Its `changes` carry the first mate's reading of words sent with the approval, each a typed edit of a declared part or step; `careful` names part ids only when the captain's words differ from the card's careful answer.
- The core's approval sentence now says to call start_plan, to file and link none of its parts by hand, to put changes in `changes`, and to ask the captain on a card first for any other words.
- A new wake, `plan-unfiled`, tells the first mate once when a default-choice approval with no words beside it filed nothing after its turn on the plan's close ended.

What a planner is now told: its plan card declares in `parts` each task the approval files and what each needs at the earliest moment that suffices, a step's prerequisites may name parts, a part only for some answers carries `when`, and the careful question's values are part ids.

Homes: the call's behavior and its fields are `update_task start_plan`'s one description, the approval rule is the core's, the planner's rule is the card contract's answer text with the shape on `emit_card parts`, and the reminder is its wake's; none is said twice.
The core's rewritten approval sentence costs about 10 tokens more than the one it replaces and start_plan's fields about 60 more than start_steps', and the fixed context stays inside its boundary (`tests/firstmate-fixed-context.test.ts`).
The host decides nothing a person meant: it checks references, applies typed changes and files; which words are changes, and whether a choice approved the plan, stay the first mate's reading.
