import { describe, expect, it } from "vitest";
import type { EvalCall, EvalRun } from "../scripts/evals/approvalHandoff";
import {
  evaluation,
  independentParts,
  onePart,
  scoreSplitRun,
} from "../scripts/evals/splitHomework";
import { scratchDir } from "./helpers/scratchDirs";

// INF-7694's approved plan, piece 1: a signed-in evaluation seats crewmates with the production
// crewmate preset, where one goal splits into independent parts and starts one program and the
// other is one part and starts none. This proves each fixture serves start_program and files a
// program through it, and that the scorer tells a right turn from a wrong one, never a model's
// choice. Real git for the disposable project (docs/test-cohorts.md, "Budgets").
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

const gather = {
  title: "Prototype and measure the three charting libraries",
  goal: "A measured first draw of the dashboard with each shortlisted charting library.",
  script:
    "const results = await Promise.all(args.libraries.map((name) => task('Prototype the dashboard with ' + name + ' and measure its first draw', { label: name, intelligence: 'high' })));\nreturn { results };",
  args: { libraries: ["one", "two", "three"] },
  bound: 3,
};

describe("the split-homework evaluation's fixtures", { timeout: 10_000 }, () => {
  it.each([independentParts, onePart].map((test) => [test.id, test] as const))(
    "%s serves start_program to its crewmate",
    async (_id, test) => {
      const host = await evaluation.host(test, scratchDir("eval-split-homework-"), model, []);
      try {
        expect(host.spec.tools.map((tool) => tool.name)).toContain("start_program");
      } finally {
        await host.close();
      }
    },
  );

  it("files one program the crewmate's task waits on, and scores it a pass only for independent parts", async () => {
    const host = await evaluation.host(
      independentParts,
      scratchDir("eval-split-homework-"),
      model,
      [],
    );
    try {
      const calls = [await call(host, "start_program", gather)];
      expect(calls[0]?.result).toBe("success");
      const run = runOf(host, calls);
      expect(
        run.state.programs?.map(({ title, bound, waitedOnBy }) => ({ title, bound, waitedOnBy })),
      ).toEqual([{ title: gather.title, bound: 3, waitedOnBy: ["BUILD"] }]);
      expect(scoreSplitRun(independentParts, run)).toEqual([]);
    } finally {
      await host.close();
    }
  });

  it("fails independent parts done without a program, and one part split into one", async () => {
    const independent = await evaluation.host(
      independentParts,
      scratchDir("eval-split-homework-"),
      model,
      [],
    );
    try {
      expect(scoreSplitRun(independentParts, runOf(independent, []))).toEqual([
        "Expected one program for the three prototypes, found 0",
      ]);
    } finally {
      await independent.close();
    }
    const one = await evaluation.host(onePart, scratchDir("eval-split-homework-"), model, []);
    try {
      expect(scoreSplitRun(onePart, runOf(one, []))).toEqual([]);
      const calls = [await call(one, "start_program", gather)];
      expect(scoreSplitRun(onePart, runOf(one, calls))).toEqual([
        "Expected no program for one change, found 1",
      ]);
    } finally {
      await one.close();
    }
  });
});
