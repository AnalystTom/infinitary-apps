import { ANYTHING_ELSE_ANSWER } from "@shared/cards";
import type { PlanChange, PlanPart } from "@shared/planParts";
import type { RequiredAction } from "@shared/requiredActions";
import { CardRefusedError } from "../session/tools";
import type { TaskRecord } from "../storage/taskRecords";
import {
  planChainRefusal,
  type StartedPlan,
  splitPlanDeclaration,
  startPlan,
} from "../tasks/planChain";
import type { CardService } from "./cardService";
import type { CrewSupervisorOptions, FirstmateHooks } from "./crewSupervisorOptions";
import type { TaskIntake } from "./intake";
import { planUnfiledWake } from "./startWakes";

export { keepPlanSteps } from "../tasks/planSteps";

/**
 * An approved plan's chain where the supervisor meets it (docs/task-graph.md,
 * "An approved plan's chain"): a plan card's declaration checked before the
 * card goes up, the first mate's start_plan, and the one reminder when that
 * call never came.
 */
export type PlanStartHost = {
  options: Pick<CrewSupervisorOptions, "tasks" | "repos">;
  cards: Pick<CardService, "newestResolutionForTask" | "holdStepsForTurn">;
  intake: Pick<TaskIntake, "plan" | "announcePlanned" | "closeUnhandled" | "dropTask">;
  /** Ends a captain's pending Start without starting the task (`HostOps.forgetPendingStart`). */
  forgetPendingStart(taskId: string): boolean;
  notifyOp: FirstmateHooks["notifyOp"];
  sweepGates: () => void;
  now: () => number;
};

/**
 * Refuses a plan card whose declaration start_plan could not file, before the
 * card goes up: parts on a task that is no answer, or a chain with a cycle or
 * an unresolved reference. A step's part prerequisites wait in the chain;
 * the rest name existing tasks, checked as any required action's are.
 */
export function checkPlanDeclaration(
  { tasks, repos }: PlanStartHost["options"],
  taskId: string,
  isAnswer: boolean,
  input: { planParts?: PlanPart[]; requiredActions?: RequiredAction[] },
): void {
  if (input.planParts === undefined) {
    if (input.requiredActions !== undefined)
      tasks.delivery.validateRequiredActions(taskId, input.requiredActions);
    return;
  }
  if (!isAnswer)
    throw new CardRefusedError(
      "Card refused: parts are for an answer task's plan card, whose approval files them. File work you found with file_followup instead.",
      "shape",
      "parts on a task that is not an answer",
    );
  const steps = input.requiredActions ?? [];
  const split = splitPlanDeclaration(input.planParts, steps);
  const refusal = planChainRefusal(
    { tasks, repos },
    taskId,
    input.planParts,
    steps.map((step) => step.id),
    split.chain.stepNeeds,
  );
  if (refusal) throw new CardRefusedError(`Card refused: ${refusal}`, "shape", refusal);
  tasks.delivery.validateRequiredActions(taskId, split.actions);
}

/**
 * The first mate's start of an approved plan (`startPlan`): its parts and
 * steps for the captain, filed in one write with the changes the words sent
 * with the approval make. The captain's answers on the plan's card decide its
 * conditional parts and its careful ones. Each step's card goes up at the end
 * of the first mate's turn, once what it waits on is done, and one sweep
 * starts each part nothing holds. A saved build of the plan the captain
 * pressed Start on is their approval, so the chain takes its place and it is
 * dropped; other open work on the plan stays for the first mate to read.
 */
export function startApprovedPlan(
  host: PlanStartHost,
  planId: string,
  input: { changes?: PlanChange[]; careful?: string[] },
): (StartedPlan & { replaced: TaskRecord[]; standing: TaskRecord[] }) | { refused: string } {
  const offer = host.options.tasks.get(planId)?.delivery?.requiredActionOffer;
  const answers = offer
    ? (host.cards.newestResolutionForTask(planId, offer.cardId)?.answers ?? [])
    : [];
  const started = startPlan(
    {
      tasks: host.options.tasks,
      repos: host.options.repos,
      file: (filing) => host.intake.plan(filing, undefined, true),
    },
    planId,
    { changes: input.changes ?? [], answers, ...(input.careful ? { careful: input.careful } : {}) },
  );
  if ("refused" in started) return started;
  if (started.again) return { ...started, replaced: [], standing: [] };
  const filed = new Set(started.filed.map((entry) => entry.task.id));
  const open = host.options.tasks.graph
    .builtOn(planId)
    .filter((task) => task.status === "open" && task.kind === "work" && !filed.has(task.id));
  const replaced = open.filter((task) => host.forgetPendingStart(task.id));
  // The first part filed carries the saved build's work, so the drop names it as its replacement.
  const carrier = started.filed.find((entry) => entry.kind === "part")?.task;
  for (const task of replaced)
    host.intake.dropTask(task.id, {
      // i18n-exempt: recorded as the drop's reason, as the first mate's own drop reasons are
      reason: "its plan's chain was filed in its place",
      ...(carrier ? { replacedBy: carrier.id } : {}),
    });
  host.cards.holdStepsForTurn(
    started.filed.flatMap((entry) => (entry.kind === "step" ? [entry.task.id] : [])),
  );
  host.intake.announcePlanned(
    started.filed.flatMap((entry) => (entry.kind === "part" ? [entry.task] : [])),
  );
  host.sweepGates();
  return { ...started, replaced, standing: open.filter((task) => !replaced.includes(task)) };
}

/**
 * The one reminder for an approved plan whose chain start_plan never filed:
 * only after a default-choice approval with no words sent beside it, since
 * any other choice or words are the first mate's to read, and only once its
 * turn on the plan's close has ended, since that turn is where it files.
 * Every plan it reads is marked, so none is read twice.
 */
export function remindUnfiledPlans(host: PlanStartHost): void {
  const { tasks } = host.options;
  for (const plan of tasks.listUnfiledPlans()) {
    const offer = plan.delivery?.requiredActionOffer;
    const chain = offer?.chain;
    if (!offer || !chain || host.intake.closeUnhandled(plan.id)) continue;
    const resolution = host.cards.newestResolutionForTask(plan.id, offer.cardId);
    const actions = resolution?.offer?.actions ?? resolution?.card.actions ?? [];
    const approved =
      resolution !== undefined &&
      actions.find((action) => action.id === resolution.action)?.default === true &&
      !(resolution.answers ?? []).some(
        (answer) =>
          answer.name === ANYTHING_ELSE_ANSWER &&
          (Boolean(answer.written?.trim()) || answer.values.some((value) => value.trim())),
      );
    tasks.delivery.recordPermissionRecords(plan.id, {
      requiredActionOffer: { ...offer, chain: { ...chain, remindedAt: host.now() } },
    });
    if (approved)
      host.notifyOp(
        planUnfiledWake(plan, {
          parts: chain.parts.map((part) => part.title),
          steps: offer.actions.map((step) => step.title),
        }),
        "agent",
        plan.id,
      );
  }
}
