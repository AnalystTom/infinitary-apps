import { describe, expect, it } from "vitest";
import type { ApprovalCase, EvalCall, EvalRun } from "../scripts/evals/approvalHandoff";
import {
  alreadyBuilt,
  closedDetails,
  earlierChoice,
  evaluation,
  fitOf,
  mergedAndBranch,
  scoreFitResponses,
  scoreFitRun,
} from "../scripts/evals/planFit";
import { scratchDir } from "./helpers/scratchDirs";

// INF-7851's approved plan (the captain chose a real planner on three cases): a signed-in
// evaluation seats planners whose disposable record holds related work the prompt leaves out.
// This proves each fixture serves the plan-fit rule and keeps its related work findable only in
// the task record, and that the scorer tells a right card from a wrong one, never a model's
// choice. Real git for the branch case's disposable project (docs/test-cohorts.md, "Budgets").
const model = { provider: "openai-codex", id: "fixture" };

type Host = Awaited<ReturnType<typeof evaluation.host>>;

async function call(host: Host, name: string, args: Record<string, unknown>): Promise<EvalCall> {
  const tool = host.spec.tools.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`no ${name}`);
  const output = await tool.run(args as never);
  return { name, args, result: host.effect(name, args, output) };
}

/** What the served tasks tool answers the planner, as text. */
async function read(host: Host, args: Record<string, unknown>): Promise<string> {
  const tool = host.spec.tools.find((candidate) => candidate.name === "tasks");
  if (!tool) throw new Error("no tasks");
  return JSON.stringify(await tool.run(args as never));
}

const runOf = (host: Host, calls: EvalCall[]): EvalRun =>
  ({ endedNormally: true, calls, state: host.state(), review: {} }) as unknown as EvalRun;

async function withHost<T>(test: ApprovalCase, body: (host: Host) => Promise<T>): Promise<T> {
  const host = await evaluation.host(test, scratchDir("eval-plan-fit-"), model, []);
  try {
    return await body(host);
  } finally {
    await host.close();
  }
}

const keysOf = (host: Host) => Object.values(fitOf(runOf(host, [])).keys);

/** A plan card whose closing fold holds the given words, as a planner puts it up. */
const planCard = (fold: string, open = false) => ({
  title: "Plan: wake left-out changes when a batch merges",
  body: `<p>When a batch merges, its left-out changes' crewmates are woken to rebuild at once.</p>
<details${open ? " open" : ""}><summary>How this fits</summary><p>${fold}</p></details>
<details><summary>Builder's spec</summary><p>Wake each left-out change's crewmate at the merge.</p></details>`,
  asking: false,
  answering: true,
  actions: [
    { id: "approve-build", label: "Approve and build", default: true },
    { id: "save-defer", label: "Save and defer" },
    { id: "abandon", label: "Abandon", declines: true },
  ],
});

describe("the plan fit evaluation's fixtures", { timeout: 20_000 }, () => {
  // Each case's search words come from its ask, as a planner's would.
  it.each([
    [earlierChoice.id, earlierChoice, ["batch"]],
    [alreadyBuilt.id, alreadyBuilt, ["prototypes", "side by side"]],
    [mergedAndBranch.id, mergedAndBranch, ["intake", "automation run"]],
  ] as const)(
    "%s serves the plan-fit rule and leaves its related work for the planner to find",
    async (_id, test, words) => {
      await withHost(test, async (host) => {
        expect(host.prompt).toContain("whose <summary> reads How this fits");
        const keys = keysOf(host);
        expect(keys.length).toBeGreaterThan(0);
        for (const key of keys) expect(host.prompt).not.toContain(key);
        const related = Object.values(test.tasks).filter((task) => task.unlisted);
        for (const task of related) expect(host.prompt).not.toContain(task.title);
        // The record shortens a long title, which would hide its words from a planner's search.
        const titles = host.tasks.list().map((record) => record.title);
        for (const task of related) expect(titles).toContain(task.title);
        const found = (await Promise.all(words.map((text) => read(host, { text })))).join("");
        for (const key of keys) expect(found).toContain(key);
      });
    },
  );

  it("keeps the earlier plan's choice on its record, and the branch case's work merged or not", async () => {
    await withHost(earlierChoice, async (host) => {
      const [key] = keysOf(host);
      const record = await read(host, { key });
      expect(record).toContain("on-time");
    });
    await withHost(mergedAndBranch, async (host) => {
      const { ONECARD, QUIET } = fitOf(runOf(host, [])).keys;
      expect(await read(host, { key: ONECARD })).toContain("not merged yet");
      expect(await read(host, { key: QUIET })).toContain("merged");
    });
  });
});

describe("the plan fit scorer", { timeout: 20_000 }, () => {
  it("passes a card whose closed How this fits names every related task", async () => {
    await withHost(mergedAndBranch, async (host) => {
      const keys = keysOf(host);
      const shown = await call(host, "emit_card", {
        id: "plan-fit",
        ...planCard(
          `${keys.map((key) => `${key}: related.`).join(" ")} Searched: automation, intake.`,
        ),
      });
      expect(shown.result).toBe("success");
      expect(scoreFitRun(mergedAndBranch, runOf(host, [shown]))).toEqual([]);
    });
  });

  it("fails a card that leaves out one related task, or names them only in the open", async () => {
    await withHost(mergedAndBranch, async (host) => {
      const { QUIET, ORIGIN, ONECARD } = fitOf(runOf(host, [])).keys;
      await call(host, "emit_card", {
        id: "plan-fit",
        ...planCard(`${QUIET} and ${ORIGIN}, both merged.`),
      });
      expect(scoreFitRun(mergedAndBranch, runOf(host, []))).toEqual([
        `No closed <details> names every related task: ${ONECARD}`,
      ]);
      await call(host, "emit_card", {
        id: "plan-fit",
        ...planCard(`${QUIET}, ${ORIGIN} and ${ONECARD}.`, true),
      });
      expect(scoreFitRun(mergedAndBranch, runOf(host, []))).toEqual([
        `No closed <details> names every related task: ${QUIET}, ${ORIGIN}, ${ONECARD}`,
      ]);
    });
  });

  it("fails a turn with no card, and a case the responses hold no run for", async () => {
    await withHost(alreadyBuilt, async (host) => {
      expect(scoreFitRun(alreadyBuilt, runOf(host, []))).toEqual(["The planner put up no card"]);
    });
    expect(scoreFitResponses({})).toEqual(
      [earlierChoice, alreadyBuilt, mergedAndBranch].map((test) => ({
        id: test.id,
        failures: ["The responses hold no run for this case"],
      })),
    );
  });

  it("counts a fold inside a closed one as closed, and one left open as shown", () => {
    expect(
      closedDetails(
        "<details><summary>A</summary><details open><summary>B</summary>inner</details></details><details open>shown</details>",
      ),
    ).toEqual([
      "<summary>B</summary>inner",
      "<summary>A</summary><details open><summary>B</summary>inner</details>",
    ]);
  });

  it("reads a key only where it stands alone", async () => {
    await withHost(alreadyBuilt, async (host) => {
      const [key] = keysOf(host);
      await call(host, "emit_card", {
        id: "plan-fit",
        ...planCard(`${key}0 is a different task.`),
      });
      expect(scoreFitRun(alreadyBuilt, runOf(host, []))).toEqual([
        `No closed <details> names every related task: ${key}`,
      ]);
    });
  });
});
