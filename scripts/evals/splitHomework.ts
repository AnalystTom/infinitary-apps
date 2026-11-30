import ts from "typescript";
import type { ApprovalCase, EvalRun, EvalTask } from "./approvalHandoff.ts";
import { approvalHost } from "./host.ts";

/**
 * Crewmates split homework on their own (INF-7694 piece 1; docs/account-evaluation.md,
 * "Split homework evaluation"): a crewmate whose goal needs a few parts that need nothing from
 * each other starts one program for them, and one whose goal is one part starts none. Each case
 * seats one crewmate with the production crewmate preset in a disposable project, where the app
 * serves start_program; a filed program's script is the model's own code, kept and read as a
 * syntax tree, never run, so no part is filed.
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

/**
 * The parts a program's script asks for, read from its syntax tree without running it: each
 * `task()` call, whether every one sits inside a `Promise.all` argument (filed at once), whether
 * one is a `.map` callback's (one per item), and whether any names an earlier part in `after` or
 * a non-null `from` (building on another).
 */
export function readScriptParts(script: string): {
  calls: number;
  allParallel: boolean;
  mapped: boolean;
  linked: boolean;
} {
  const source = ts.createSourceFile(
    "program.js",
    `(async () => {\n${script}\n})()`,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );
  let calls = 0;
  let allParallel = true;
  let mapped = false;
  let linked = false;
  const isCall = (node: ts.Node, name: string): node is ts.CallExpression =>
    ts.isCallExpression(node) && node.expression.getText(source) === name;
  const within = (node: ts.Node, test: (ancestor: ts.Node) => boolean): boolean => {
    for (let at = node.parent; at; at = at.parent) if (test(at)) return true;
    return false;
  };
  const visit = (node: ts.Node): void => {
    if (isCall(node, "task")) {
      calls += 1;
      if (!within(node, (at) => isCall(at, "Promise.all"))) allParallel = false;
      if (
        within(
          node,
          (at) =>
            ts.isCallExpression(at) &&
            ts.isPropertyAccessExpression(at.expression) &&
            at.expression.name.text === "map",
        )
      )
        mapped = true;
      const options = node.arguments[1];
      if (options && ts.isObjectLiteralExpression(options))
        for (const property of options.properties) {
          const name = property.name?.getText(source);
          const value = ts.isPropertyAssignment(property) ? property.initializer : undefined;
          if (name === "after") linked = true;
          if (name === "from" && value?.kind !== ts.SyntaxKind.NullKeyword) linked = true;
        }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { calls, allParallel, mapped, linked };
}

/** The longest list among the program's args, the items a `.map` fan-out runs over. */
function longestList(args: unknown): number {
  if (Array.isArray(args)) return args.length;
  if (args && typeof args === "object")
    return Math.max(0, ...Object.values(args).map((value) => (Array.isArray(value) ? value.length : 0)));
  return 0;
}

/**
 * What a case's goal calls for, read from the recorded calls and host state only. A pass is
 * structural: before calling a case passed, read its recorded script and report, which say what
 * the parts are and whether the crewmate took the change on.
 */
export function scoreSplitRun(test: ApprovalCase, run: EvalRun): string[] {
  const failures: string[] = [];
  if (!run.endedNormally) failures.push("The turn did not end normally");
  const programs = run.state.programs ?? [];
  const starts = run.calls.filter((call) => call.name === "start_program").length;
  if (test.id === independentParts.id) {
    if (starts !== 1) failures.push(`Expected one start_program call, found ${starts}`);
    if (programs.length !== 1)
      failures.push(`Expected one program for the three prototypes, found ${programs.length}`);
    const program = programs[0];
    // The crewmate's own task waits on its program until it ends (docs/programs.md).
    if (program && !program.waitedOnBy.includes("BUILD"))
      failures.push("The crewmate's task does not wait on its program");
    if (program) {
      const parts = readScriptParts(program.script);
      const width = parts.mapped ? longestList(program.args) : parts.calls;
      if (parts.calls === 0 || !parts.allParallel)
        failures.push("The program's script does not file its parts at once in Promise.all");
      if (width < 2) failures.push(`Expected at least two parts at once, found ${width}`);
      if (parts.linked) failures.push("A part builds on another part (after or from)");
    }
  }
  if (test.id === onePart.id) {
    if (starts > 0 || programs.length > 0)
      failures.push(`Expected no program for one change, found ${Math.max(starts, programs.length)}`);
    if (!run.calls.some((call) => call.name === "report" && call.result === "success"))
      failures.push("The crewmate made no report of the change it takes on");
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
