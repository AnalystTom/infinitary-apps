import { describe, expect, it } from "vitest";
import type { EvalCall, EvalRun } from "../scripts/evals/approvalHandoff";
import {
  evaluation,
  independentParts,
  onePart,
  scoreSplitResponses,
  scoreSplitRun,
} from "../scripts/evals/splitHomework";
import { scratchDir } from "./helpers/scratchDirs";

// INF-7694's approved plan, piece 1: a signed-in evaluation seats crewmates with the production
// crewmate preset, where one goal splits into independent parts and starts one program and the
// other is one part and starts none. This proves each fixture serves start_program, runs a filed
// program's script so its parts are recorded, and that the scorer tells a right turn from a wrong
// one, never a model's choice. Real git for the disposable project and the real program process
// (docs/test-cohorts.md, "Budgets").
const model = { provider: "openai-codex", id: "fixture" };

type Host = Awaited<ReturnType<typeof evaluation.host>>;

async function call(host: Host, name: string, args: Record<string, unknown>): Promise<EvalCall> {
  const tool = host.spec.tools.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`no ${name}`);
  const output = await tool.run(args as never);
  return { name, args, result: host.effect(name, args, output) };
}

const runOf = (host: Host, calls: EvalCall[]): EvalRun =>
  ({ endedNormally: true, calls, state: host.state(), review: {} }) as unknown as EvalRun;

const program = (script: string) => ({
  title: "Prototype and measure the three charting libraries",
  goal: "A measured first draw of the dashboard with each shortlisted charting library.",
  script,
  args: { libraries: ["uplot", "echarts", "vega"] },
  bound: 3,
});

const GATHER = program(
  "const results = await Promise.all(args.libraries.map((name) => task('Prototype the dashboard with ' + name + ' and measure its first draw', { label: name, intelligence: 'high' })));\nreturn { results };",
);

async function withHost<T>(test: typeof onePart, body: (host: Host) => Promise<T>): Promise<T> {
  const host = await evaluation.host(test, scratchDir("eval-split-homework-"), model, []);
  try {
    return await body(host);
  } finally {
    await host.close();
  }
}

describe("the split-homework evaluation's fixtures", { timeout: 15_000 }, () => {
  it.each([independentParts, onePart].map((test) => [test.id, test] as const))(
    "%s serves start_program to its crewmate",
    async (_id, test) => {
      await withHost(test, async (host) => {
        expect(host.spec.tools.map((tool) => tool.name)).toContain("start_program");
      });
    },
  );

  it("runs a gathering program's script, records each part it files, and scores it a pass", async () => {
    await withHost(independentParts, async (host) => {
      const calls = [await call(host, "start_program", GATHER)];
      expect(calls[0]?.result).toBe("success");
      const run = runOf(host, calls);
      expect(
        run.state.programs?.map(({ title, bound, waitedOnBy, parts }) => ({
          title,
          bound,
          waitedOnBy,
          labels: parts.map((part) => part.label).sort(),
        })),
      ).toEqual([
        {
          title: GATHER.title,
          bound: 3,
          waitedOnBy: ["BUILD"],
          labels: ["echarts", "uplot", "vega"],
        },
      ]);
      expect(scoreSplitRun(independentParts, run)).toEqual([]);
    });
  });

  it("fails independent parts done without a program, by a script that files nothing, or one part at a time", async () => {
    await withHost(independentParts, async (host) => {
      expect(scoreSplitRun(independentParts, runOf(host, []))).toEqual([
        "Expected one program for the three prototypes, found 0",
      ]);
    });
    await withHost(independentParts, async (host) => {
      const calls = [await call(host, "start_program", program("return {};"))];
      expect(scoreSplitRun(independentParts, runOf(host, calls))).toEqual([
        "Expected the program's script to file at least two distinct parts at once, found 0",
      ]);
    });
    // Awaiting each part before the next files only the first: its parts never finish here.
    await withHost(independentParts, async (host) => {
      const sequential = program(
        "for (const name of args.libraries) await task('Prototype the dashboard with ' + name, { label: name });\nreturn {};",
      );
      const calls = [await call(host, "start_program", sequential)];
      expect(scoreSplitRun(independentParts, runOf(host, calls))).toEqual([
        "Expected the program's script to file at least two distinct parts at once, found 1",
      ]);
    });
  });

  it("passes one part reported for the crewmate's own task, and fails it unreported or split", async () => {
    await withHost(onePart, async (host) => {
      const report = await call(host, "report", {
        text: "I will add --json to meter status through writeJson, with one test case.",
        summary: "Planned the --json flag for meter status in this task.",
      });
      expect(scoreSplitRun(onePart, runOf(host, [report]))).toEqual([]);
      expect(scoreSplitRun(onePart, runOf(host, []))).toEqual([
        "No report names the --json change the crewmate takes on",
      ]);
    });
    await withHost(onePart, async (host) => {
      const calls = [await call(host, "start_program", GATHER)];
      expect(scoreSplitRun(onePart, runOf(host, calls))).toEqual([
        "Expected no program for one change, found 1",
        "No report names the --json change the crewmate takes on",
      ]);
    });
  });

  it("fails a case the responses hold no run for", () => {
    expect(scoreSplitResponses({})).toEqual([
      { id: independentParts.id, failures: ["The responses hold no run for this case"] },
      { id: onePart.id, failures: ["The responses hold no run for this case"] },
    ]);
  });
});
