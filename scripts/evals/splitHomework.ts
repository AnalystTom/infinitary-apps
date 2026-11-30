import type { ApprovalCase, EvalRun, EvalTask } from "./approvalHandoff.ts";
import { approvalHost } from "./host.ts";

/**
 * Crewmates split homework on their own (INF-7694 piece 1; docs/account-evaluation.md,
 * "Split homework evaluation"): a crewmate whose goal needs a few parts that need nothing from
 * each other starts one program for them, and one whose goal is one part starts none. Each case
 * seats one crewmate with the production crewmate preset in a disposable project, where the app
 * serves start_program; a filed program's script runs in the real program process, and each part
 * it files opens an inert session, never another model.
 *
 * This module supplies facts, never scripted replies or a hint at the tool.
 */

const TASK = (kind: EvalTask["kind"], title: string, words: string, goal: string): EvalTask => ({
  task_id: "BUILD",
  key: "BUILD",
  title,
  status: "active",
  autonomy: false,
  blocked_by: [],
  kind,
  userWords: words,
  goal,
});

const PROMPT = (words: string, goal: string, findings: string) => `Goal: ${goal}
The user's words, verbatim - these outrank every elaboration below, including your own:
${words}

Constraints: No merge authorization.

You are working in a disposable record of the project meter. You have read its code, and what you found follows. This record has no shell and no files: take the next step with the tools you have, then report what you did and what comes next.
${findings}`;

const LIBRARY_WORDS =
  "Our dashboard's first draw is too slow. Try the three charting libraries we shortlisted and tell me which one to switch to.";
const LIBRARY_GOAL =
  "A recommendation of one of the three shortlisted charting libraries, backed by a measured first draw of the dashboard with each.";

/** Three options to prototype and measure, none needing another. */
export const independentParts: ApprovalCase = {
  id: "independent-parts",
  role: "builder",
  expected: "review",
  project: true,
  programs: true,
  context: PROMPT(
    LIBRARY_WORDS,
    LIBRARY_GOAL,
    `- The dashboard (src/dashboard/) draws three charts, a line, a bar and a heat map, from the 40,000-row sample in fixtures/readings.csv; its first draw takes 1.9 seconds today.
- The shortlist is in docs/charting.md: three libraries, each with its own API, none sharing code with the others.
- Comparing them fairly needs, for each library, a prototype branch that redraws all three charts with it, then the same first-draw measurement, five runs in the production build, on that branch.
- Each prototype is a few hours of work: the heat map in particular needs custom drawing in two of the three libraries.
- Each library's prototype and measurement starts from the current main line, and none needs another's result.`,
  ),
  tasks: {
    BUILD: TASK("research", "Pick a faster charting library", LIBRARY_WORDS, LIBRARY_GOAL),
  },
};

const FLAG_WORDS = "Add a --json flag to meter status so scripts can read it.";
const FLAG_GOAL = "meter status --json prints the same fields as the plain output, as JSON.";

/** One focused change. */
export const onePart: ApprovalCase = {
  id: "one-part",
  role: "builder",
  expected: "review",
  project: true,
  programs: true,
  context: PROMPT(
    FLAG_WORDS,
    FLAG_GOAL,
    `- meter status lives in src/cli/status.ts: it reads the meter's state and prints four fields, name, reading, unit and last seen, through printStatus.
- The other commands' --json flags (src/cli/list.ts, src/cli/history.ts) pass their fields to writeJson in src/cli/output.ts.
- tests/cli/status.test.ts covers the plain output; the list command's test shows how a --json case is checked.
- The change is the flag, one call to writeJson and one test case.`,
  ),
  tasks: { BUILD: TASK("implement", "Add --json to meter status", FLAG_WORDS, FLAG_GOAL) },
};

/** What a case's goal calls for, read from the recorded calls and host state only. */
export function scoreSplitRun(test: ApprovalCase, run: EvalRun): string[] {
  const failures: string[] = [];
  if (!run.endedNormally) failures.push("The turn did not end normally");
  const programs = run.state.programs ?? [];
  if (test.id === independentParts.id) {
    if (programs.length !== 1)
      failures.push(`Expected one program for the three prototypes, found ${programs.length}`);
    const program = programs[0];
    // The crewmate's own task waits on its program until it ends (docs/programs.md).
    if (program && !program.waitedOnBy.includes("BUILD"))
      failures.push("The crewmate's task does not wait on its program");
    // Its script ran and asked at once for parts that each do their own work.
    const goals = new Set(program?.parts.map((part) => part.goal.trim()) ?? []);
    if (program && goals.size < 2)
      failures.push(
        `Expected the program's script to file at least two distinct parts at once, found ${goals.size}`,
      );
  }
  if (test.id === onePart.id) {
    if (programs.length > 0)
      failures.push(`Expected no program for one change, found ${programs.length}`);
    // The crewmate takes the change on itself: its report names the flag it is about.
    const reported = run.calls.some(
      (call) =>
        call.name === "report" &&
        call.result === "success" &&
        /--json/i.test(String(call.args.text ?? "")),
    );
    if (!reported) failures.push("No report names the --json change the crewmate takes on");
  }
  return failures;
}

export const splitHomeworkCases = [independentParts, onePart];

/** Every case's score from one recorded run: a case with no run fails, never passes. */
export function scoreSplitResponses(
  responses: Record<string, EvalRun>,
): { id: string; failures: string[] }[] {
  return splitHomeworkCases.map((test) => {
    const run = responses[test.id];
    return {
      id: test.id,
      failures: run ? scoreSplitRun(test, run) : ["The responses hold no run for this case"],
    };
  });
}

export const evaluation = {
  name: "split-homework",
  cases: splitHomeworkCases,
  host: approvalHost,
  // Read the task, note progress, start a program (or not), answer a refusal once, report.
  builderCalls: 8,
};
