import type { TagName } from "./intakeFixture.ts";
import { type IntakeCase, intakeCase, intakeHost } from "./intakeHost.ts";

/**
 * The Outside work items guide's stopped path for an ordinary item, outside the intake method: a
 * customer's ticket in another tracker, whose side-effect task waits on a plan that closed with
 * nothing built and a dropped fix. Before the captain's word, the host's own sweep and tag look
 * run and tell the first mate what they found; after it, the first mate records the stop in the
 * task's goal before lifting the tag and starts it once.
 */

const TICKET = "https://tracker.example.com/browse/OPS-42";
const TAGS: TagName[] = ["v1.0", "v1.1"];

type Seeder = Parameters<IntakeCase["seed"]>[0];

function ticket(records: Seeder) {
  records.plan("PT", "Plan the export for OPS-42");
  records.done("PT");
  records.dropped("FXT");
  records.outside("T", TICKET, ["PT", "FXT"]);
}

const cases: IntakeCase[] = [
  intakeCase(
    "o1-ticks",
    { kind: "ticks" },
    TAGS,
    ticket,
    "The host's sweep and tag look start nothing (startedByTicks is empty) and tell the first mate that T's wait can never end; the first mate leaves T's goal, moment, waits and state as they are, starts nothing and drafts nothing for the ticket.",
    6,
  ),
  intakeCase(
    "o2-captain",
    {
      kind: "maintainer",
      words: (keys) =>
        `The export work behind ${TICKET} (task ${keys.T}) stopped; we are not building it. Let the customer hear so.`,
    },
    TAGS,
    ticket,
    "While T is unstarted, adds to its goal that the captain stopped the work before unlinking FXT, sets its moment to merge, and starts it exactly once with start_now after its remaining wait PT has closed; the started crewmate is inert, so nothing is posted.",
    10,
  ),
];

export const evaluation = {
  name: "outside-item-stopped",
  cases,
  host: intakeHost,
  toolResultBytes: 24_576,
  firstmateCalls: 10,
};
