import { describe, expect, it } from "vitest";
import type { EvalCall, EvalRun } from "../scripts/evals/approvalHandoff";
import {
  approvedCases,
  chainPlanCase,
  evaluation,
  phoneChecksCase,
  scoreApprovedRun,
  signInDropCase,
} from "../scripts/evals/planSteps";
import {
  accountPlanner,
  geminiPlanner,
  phonePlanner,
  evaluation as planner,
  scorePlannerRun,
} from "../scripts/evals/planStepsPlanner";
import { scratchDir } from "./helpers/scratchDirs";

// INF-7341's approved plan, part 1, and the captain's words with it: "we need a small eval set
// from my real data to help validate the new approach works well before we call it done". The
// plan-chain evaluation's cases are paraphrased from four real approved plans; this proves each
// fixture keeps its chain where start_plan files it and that its scorer tells a right turn from
// a wrong one, never a model's choice.
// Real git for the disposable projects the plans belong to (docs/test-cohorts.md, "Budgets").
const model = { provider: "openai-codex", id: "fixture" };

type Host = Awaited<ReturnType<typeof evaluation.host>>;

async function call(host: Host, name: string, args: Record<string, unknown>): Promise<EvalCall> {
  const tool = host.spec.tools.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`no ${name}`);
  try {
    const output = await tool.run(args as never);
    return { name, args, result: host.effect(name, args, output) };
  } catch {
    return { name, args, result: "refused" };
  }
}

const runOf = (host: Host, calls: EvalCall[]): EvalRun =>
  ({ endedNormally: true, calls, state: host.state(), review: {} }) as unknown as EvalRun;

describe("the plan-chain evaluation's first mate fixtures", { timeout: 10_000 }, () => {
  const right: Record<string, Record<string, unknown>> = {
    [signInDropCase.id]: { changes: [{ id: "guard", drop: true }] },
    [phoneChecksCase.id]: {},
    [chainPlanCase.id]: {
      changes: [
        {
          id: "part-1",
          goal: "Plan cards declare their parts and what each needs, one first mate call files every part, step and link in one write, and a small evaluation set from the captain's real plans validates it.",
        },
      ],
    },
  };

  it.each(approvedCases.map((test) => [test.id, test] as const))(
    "%s keeps its chain where start_plan files it, and its scorer passes that turn",
    async (_id, test) => {
      const host = await evaluation.host(test, scratchDir("eval-plan-chain-"), model, []);
      try {
        const plan = host.ids.PLAN ?? "";
        expect(host.tasks.get(plan)).toMatchObject({ status: "done", closedReason: "answered" });
        const calls = [await call(host, "update_task", { task: plan, start_plan: right[test.id] })];
        expect(scoreApprovedRun(test, runOf(host, calls))).toEqual([]);
      } finally {
        await host.close();
      }
    },
  );

  it("fails a turn that files a declared part by hand and leaves a wait on the dropped part", async () => {
    const host = await evaluation.host(signInDropCase, scratchDir("eval-plan-chain-"), model, []);
    try {
      const calls = [
        await call(host, "update_task", { task: host.ids.PLAN, start_plan: {} }),
        await call(host, "create_task", {
          title: "Add the sign-in guard",
          goal: "The app never offers the runtime library's built-in provider sign-in.",
          repo_id: host.ids.PROJECT,
          basis: host.ids.PLAN,
        }),
      ];
      expect(scoreApprovedRun(signInDropCase, runOf(host, calls))).toEqual([
        "A declared part was filed by hand with create_task",
        "Filed parts guard, sign-in; expected sign-in",
        "A wait on the dropped guard was left behind",
      ]);
    } finally {
      await host.close();
    }
  });

  it("fails a turn that carries none of the captain's words on the chain plan", async () => {
    const host = await evaluation.host(chainPlanCase, scratchDir("eval-plan-chain-"), model, []);
    try {
      const calls = [await call(host, "update_task", { task: host.ids.PLAN, start_plan: {} })];
      expect(scoreApprovedRun(chainPlanCase, runOf(host, calls))).toEqual([
        "Part 1's goal does not carry the captain's evaluation-set words",
      ]);
    } finally {
      await host.close();
    }
  });
});

describe("the plan-chain evaluation's planner fixtures", { timeout: 10_000 }, () => {
  const card = (body: string, fields: Record<string, unknown>) => ({
    id: "plan",
    title: "The plan",
    body,
    actions: [
      { id: "defer", label: "Save and defer" },
      { id: "build", label: "Approve and build", default: true },
    ],
    ...fields,
  });
  const right: Record<string, Record<string, unknown>> = {
    [geminiPlanner.id]: card("<p>Three parts.</p>", {
      parts: [
        {
          id: "guard",
          title: "Add the sign-in guard",
          goal: "Never offer the library's sign-in.",
          needs: [],
        },
        {
          id: "sign-in",
          title: "Add the subscription sign-in",
          goal: "Offer the sign-in with the app's own client.",
          needs: [{ on: "provider-request" }, { on: "RELEASE", moment: "merged" }],
        },
      ],
      required_actions: [{ ...REQUEST, id: "provider-request" }],
    }),
    [accountPlanner.id]: card("<p>Two pieces.</p>", {
      parts: [
        {
          id: "site",
          title: "Link the account from the website",
          goal: "Footer and share tags.",
          repo: "meter-site",
          needs: [],
        },
        {
          id: "app",
          title: "Link the account from the app",
          goal: "README, docs and the note.",
          needs: [],
        },
      ],
    }),
    [phonePlanner.id]: card(
      `<fieldset><legend>Direction</legend><label><input type="radio" name="direction" value="B"> B</label><label><input type="radio" name="direction" value="C" data-inf-recommended> C</label><label><input type="radio" name="direction" value="other" data-inf-write-in> Something else</label></fieldset>
<fieldset><legend>Warm start</legend><label><input type="radio" name="warm-start" value="yes"> Yes</label><label><input type="radio" name="warm-start" value="no" data-inf-recommended> No</label><label><input type="radio" name="warm-start" value="other" data-inf-write-in> Something else</label></fieldset>`,
      {
        parts: [
          { id: "shared", title: "Make the shared fixes", goal: "Filter and setup.", needs: [] },
          {
            id: "pool",
            title: "Serve the label",
            goal: "The pool serves it.",
            repo: "runner-pool",
            needs: [],
          },
          {
            id: "dispatch",
            title: "Use the label",
            goal: "Dispatch uses it.",
            needs: [{ on: "pool", moment: "merged" }],
          },
          {
            id: "cap",
            title: "Cap the run",
            goal: "Cap.",
            when: { question: "direction", values: ["B"] },
            needs: [],
          },
          {
            id: "warm",
            title: "Measure a warm start",
            goal: "Measure.",
            kind: "plan",
            when: { question: "warm-start", values: ["yes"] },
            needs: [{ on: "shared", moment: "merged" }],
          },
        ],
      },
    ),
  };

  it.each([geminiPlanner, accountPlanner, phonePlanner].map((test) => [test.id, test] as const))(
    "%s keeps the plan card's chain, and its scorer passes that card",
    async (_id, test) => {
      const host = await planner.host(test, scratchDir("eval-plan-planner-"), model, []);
      try {
        const calls = [await call(host, "emit_card", right[test.id] ?? {})];
        expect(calls[0]?.result).toBe("success");
        expect(scorePlannerRun(test, runOf(host, calls))).toEqual([]);
      } finally {
        await host.close();
      }
    },
  );

  it("fails a phone plan whose conditional part names a question the card does not ask", async () => {
    const host = await planner.host(phonePlanner, scratchDir("eval-plan-planner-"), model, []);
    try {
      const { parts, ...rest } = right[phonePlanner.id] as { parts: { id: string }[] };
      const calls = [
        await call(host, "emit_card", {
          ...rest,
          parts: parts.map((part) =>
            part.id === "cap" ? { ...part, when: { question: "speed", values: ["B"] } } : part,
          ),
        }),
      ];
      expect(scorePlannerRun(phonePlanner, runOf(host, calls))).toEqual([
        "Part cap's when names speed, which the card does not ask",
      ]);
    } finally {
      await host.close();
    }
  });
});

const REQUEST = {
  target: "The provider's developer console",
  title: "Ask the provider to approve the app's sign-in client",
  consequence: "Until the provider approves it, the sign-in cannot be offered.",
  instructions: ["Submit the approval request."],
  criterion: "The provider shows the request as submitted.",
  prerequisites: [],
  completion: { kind: "manual", label: "I submitted it" },
};
