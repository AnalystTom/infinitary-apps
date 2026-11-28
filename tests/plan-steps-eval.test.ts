import { describe, expect, it } from "vitest";
import { evaluation, GOOGLE_REQUEST, planStepsCase } from "../scripts/evals/planSteps";
import { startPlanSteps } from "../src/core/tasks/planSteps";
import { scratchDir } from "./helpers/scratchDirs";

// INF-7250 finding 3 (the captain's pick: every step only they can do is its own task,
// with the right dependency chain): the live evaluation serves the first mate a plan whose
// approved card kept a step only the captain can do, so the start_steps call it is told
// to make has a step to file. This proves the disposable fixture, never a model's choice.
describe("the plan-steps evaluation's fixture", () => {
  it("keeps the approved plan's step for the captain where start_steps files it", async () => {
    const model = { provider: "openai-codex", id: "fixture" };
    const host = await evaluation.host(planStepsCase, scratchDir("eval-plan-steps-"), model, []);
    try {
      const plan = host.ids.PLAN ?? "";
      expect(host.tasks.get(plan)).toMatchObject({ status: "done", closedReason: "answered" });
      const started = startPlanSteps(host.tasks, plan);
      expect("steps" in started && started.steps.map((step) => step.title)).toEqual([
        GOOGLE_REQUEST.title,
      ]);
    } finally {
      await host.close();
    }
  });
});
