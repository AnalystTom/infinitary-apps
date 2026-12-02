# Work keeps one source when a turn read a message and a run

INF-8205 found an Outside intake round (INF-8162) started from a drain that served the rule's run beside the captain's parked words on an unrelated question.
The first mate's `spawn_crewmate` named neither, so the host took the latest read message as the round's source: the round saved no automation origin, served no rule, got no standing answers and was briefed as the captain's quick answer.
Naming the run with `origin` would not have helped: with `ask_id` omitted, the host still attached the message and dropped the named origin.
The captain chose "Switch them on and start the fixes" on INF-8205's card, and this fix was filed from that work.

What changed for the first mate:

- `create_task`'s `origin` description, which `spawn_crewmate`'s points at, now covers a turn that read a captain message, and says the run, choice or report it names is what the work answers in place of a message. A filing that names `origin` and leaves `ask_id` out now saves that origin and attaches no message.
- A filing that names neither `ask_id` nor `origin`, in a turn that read the captain's message and an automation's run, is refused. The refusal names the message's id and each run by the name `origin` takes, so the retry names one.
- A filing that names both a message with `ask_id` and an `origin` is refused, since work keeps one source and the host never keeps one while dropping the other.

The core's "omitted for the latest" rule still holds for every other call, so the core is unchanged.

Homes: the `origin` parameter's description, and the two refusals in `withAskAttribution`, which are the one home of the rules they state.
The description grows by about 5 tokens of fixed context (characters / 4).

Served sentences removed or altered (`node scripts/served-sentences.ts`):

1. tool create_task · origin
   - Before: When this turn read several automation runs, card choices or crewmate reports and no captain message: the one answered, by automation id, card id or reporting task key.
   - After: When this turn read several automation runs, card choices, crewmate reports or captain messages: the one answered, by automation id, card id or reporting task key, in place of a message.
   - Mark: kept, with "and no captain message" dropped, since a named origin now holds when a captain message was read, and "in place of a message" added, since it now replaces the latest message as the work's source.
