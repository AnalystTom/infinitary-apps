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
// other is one part and starts none. This proves each fixture serves start_program and keeps a
// filed program's script unrun, and that the scorer tells a right turn from a wrong one, never a
// model's choice. Real git for the disposable project (docs/test-cohorts.md, "Budgets").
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

  it("keeps a gathering program's script unrun, and scores it a pass", async () => {
    await withHost(independentParts, async (host) => {
      const calls = [await call(host, "start_program", GATHER)];
      expect(calls[0]?.result).toBe("success");
      const run = runOf(host, calls);
      expect(run.state.programs).toEqual([
        {
          title: GATHER.title,
          bound: 3,
          script: GATHER.script,
          args: GATHER.args,
          waitedOnBy: ["BUILD"],
        },
      ]);
      // The script is read, never run: no part is filed.
      expect(host.tasks.list().filter((task) => task.shape?.program_part)).toEqual([]);
      expect(scoreSplitRun(independentParts, run)).toEqual([]);
    });
  });

  it.each([
    [
      "files nothing",
      "return {};",
      [
        "The program's script does not file its parts at once in Promise.all",
        "Expected at least two parts at once, found 0",
      ],
    ],
    [
      "awaits one part before the next",
      "for (const name of args.libraries) await task('Prototype the dashboard with ' + name, { label: name });\nreturn {};",
      [
        "The program's script does not file its parts at once in Promise.all",
        "Expected at least two parts at once, found 1",
      ],
    ],
    [
      "builds each part on the last",
      "const [a] = await Promise.all([task('Prototype with uplot', { label: 'a' })]);\nconst [b, c] = await Promise.all([task('Prototype with echarts', { label: 'b', after: ['a'] }), task('Prototype with vega', { label: 'c', from: 'a' })]);\nreturn {};",
      ["A part builds on another part (after or from)"],
    ],
    [
      "files one part",
      "return await Promise.all([task('Prototype all three libraries and measure them', { label: 'all' })]);",
      ["Expected at least two parts at once, found 1"],
    ],
  ] as const)("fails independent parts whose program %s", async (_what, script, failures) => {
    await withHost(independentParts, async (host) => {
      const calls = [await call(host, "start_program", program(script))];
      expect(scoreSplitRun(independentParts, runOf(host, calls))).toEqual(failures);
    });
  });

  it("fails independent parts done without a program", async () => {
    await withHost(independentParts, async (host) => {
      expect(scoreSplitRun(independentParts, runOf(host, []))).toEqual([
        "Expected one start_program call, found 0",
        "Expected one program for the three prototypes, found 0",
      ]);
    });
  });

  it("passes one part the crewmate reports on, and fails it unreported or split", async () => {
    await withHost(onePart, async (host) => {
      const report = await call(host, "report", {
        text: "I will add --json to meter status through writeJson, with one test case.",
        summary: "Planned the --json flag for meter status in this task.",
      });
      expect(scoreSplitRun(onePart, runOf(host, [report]))).toEqual([]);
      expect(scoreSplitRun(onePart, runOf(host, []))).toEqual([
        "The crewmate made no report of the change it takes on",
      ]);
    });
    await withHost(onePart, async (host) => {
      const calls = [await call(host, "start_program", GATHER)];
      expect(scoreSplitRun(onePart, runOf(host, calls))).toEqual([
        "Expected no program for one change, found 1",
        "The crewmate made no report of the change it takes on",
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
