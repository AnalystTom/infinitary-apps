import { type DomNode, ELEMENT_TYPES, NON_COPY, textOf } from "@shared/cardHeadings";
import { type Said, type SaidPart, said, saidMark, saidPart } from "@shared/i18n/said";
import type { PlanNeed, PlanPart } from "@shared/planParts";
import type { RequiredAction } from "@shared/requiredActions";
import { parseDocument } from "htmlparser2";
import type { TaskRecord } from "../storage/taskRecords";
import { needWaitsForMerge, partRepoId } from "../tasks/planChain";
import type { TaskService } from "../tasks/taskService";
import { escapeCardText } from "./cardText";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";

/**
 * When each part of a plan starts, drawn by the host at the end of a plan
 * card's body from what the card declares (docs/task-graph.md, "An approved
 * plan's chain"; design skill ResponseCard, "When each part starts"): one
 * row per part with its title and the moment start_plan would start it, read
 * by the same rule start_plan files by (`needWaitsForMerge`), so the card and
 * the filing never disagree. Each line is a saved fact (`saidMark`), so the
 * Mac and the phone word it in their own language when they draw the body.
 * A card that declares no parts gets no strip: the empty string.
 */
export function planPartsStrip(
  { tasks, repos }: Pick<CrewSupervisorOptions, "tasks" | "repos">,
  planId: string,
  input: { body?: string; planParts?: PlanPart[]; requiredActions?: RequiredAction[] },
): string {
  const parts = input.planParts ?? [];
  if (!parts.length) return "";
  const planRepo = tasks.get(planId)?.repoId ?? undefined;
  const steps = new Map((input.requiredActions ?? []).map((step) => [step.id, step]));
  const byId = new Map(parts.map((part) => [part.id, part]));
  const labels = choiceLabels(input.body ?? "");
  const line = (fact: Said, attributes = "") => saidMark(fact, "p", attributes);
  const rows = parts.map((part, at) => {
    const repoId = partRepoId(repos, part, planRepo);
    const needs = part.needs.map((need) =>
      needWords(tasks, need, byId, steps, repoId, (other) => partRepoId(repos, other, planRepo)),
    );
    const starts =
      needs.length === 0
        ? line(said("planPartStartsAtApproval"))
        : needs.length === 1
          ? line(said("planPartStartsAfter", { need: needs[0] as SaidPart }))
          : `${line(said("planPartStartsAfterAll"))}<ul>${needs.map((need) => `<li>${saidMark(need as Said)}</li>`).join("")}</ul>`;
    const onlyIf = part.when
      ? line(
          said("planPartOnlyIf", {
            choice: part.when.values
              .map((value) => labels.get(`${part.when?.question}\u0000${value}`) ?? value)
              .join(" / "),
          }),
          "data-inf-plan-only-if",
        )
      : "";
    const plans = part.kind === "plan" ? line(said("planPartPlansFirst")) : "";
    return `<li data-inf-plan-part="${escapeCardText(part.id)}"><span class="inf-plan-part-n">${at + 1}</span><div><strong>${escapeCardText(part.title)}</strong>${starts}${onlyIf}${plans}</div></li>`;
  });
  return `<section class="inf-plan-parts" data-inf-plan-parts>${saidMark(said("planPartsLead"), "div", 'class="inf-plan-parts-k"')}<ol>${rows.join("")}</ol></section>`;
}

/** One need as the words that finish "Starts after …". */
function needWords(
  tasks: Pick<TaskService, "resolve">,
  need: PlanNeed,
  parts: ReadonlyMap<string, PlanPart>,
  steps: ReadonlyMap<string, RequiredAction>,
  repoId: string | undefined,
  repoOf: (part: PlanPart) => string | undefined,
): SaidPart {
  const step = steps.get(need.on);
  if (step) return saidPart("planNeedStepDone", { title: step.title });
  const part = parts.get(need.on);
  if (part) {
    // Each row is numbered, so a part names the one it needs by its number.
    const named = { part: String([...parts.keys()].indexOf(need.on) + 1) };
    if (part.kind === "plan") return saidPart("planNeedPartDone", named);
    return needWaitsForMerge(need, repoOf(part), repoId)
      ? saidPart("planNeedPartMerged", named)
      : saidPart("planNeedPartApproved", named);
  }
  // The card's check resolved every other need to an existing task.
  const task = tasks.resolve(need.on) as TaskRecord;
  const named = { key: task.key || need.on, title: task.title };
  if (task.shape?.deliverable === "answer") return saidPart("planNeedTaskDone", named);
  return needWaitsForMerge(need, task.repoId ?? undefined, repoId)
    ? saidPart("planNeedTaskMerged", named)
    : saidPart("planNeedTaskApproved", named);
}

type LabelNode = DomNode & { attribs?: Record<string, string>; parent?: LabelNode | null };

/**
 * Each choice option's words in a body, by its control name and value: the
 * label it sits in or that names its id, or a select option's own words, so
 * a part's condition reads as the captain's option rather than its value.
 */
function choiceLabels(body: string): Map<string, string> {
  const document = parseDocument(body, { decodeEntities: true });
  const words = (node: DomNode) => textOf(node).replace(/\s+/g, " ").trim();
  const byFor = new Map<string, string>();
  const inputs: { node: LabelNode; label?: string }[] = [];
  const out = new Map<string, string>();
  const walk = (nodes: DomNode[], label: string | undefined): void => {
    for (const node of nodes as LabelNode[]) {
      if (!ELEMENT_TYPES.has(node.type)) continue;
      const tag = node.name?.toLowerCase() ?? "";
      if (NON_COPY.has(tag)) continue;
      const attrs = node.attribs ?? {};
      if (tag === "label") {
        const text = words(node);
        if (attrs.for) byFor.set(attrs.for, text);
        walk(node.children ?? [], text);
        continue;
      }
      if (tag === "input" && attrs.name) inputs.push({ node, ...(label ? { label } : {}) });
      if (tag === "select" && attrs.name)
        for (const option of node.children ?? []) {
          const opt = option as LabelNode;
          if (opt.name?.toLowerCase() !== "option") continue;
          const text = words(opt);
          out.set(`${attrs.name}\u0000${opt.attribs?.value ?? text}`, text);
        }
      walk(node.children ?? [], label);
    }
  };
  walk(document.children as unknown as DomNode[], undefined);
  for (const { node, label } of inputs) {
    const attrs = node.attribs ?? {};
    const text = label ?? (attrs.id ? byFor.get(attrs.id) : undefined);
    if (text) out.set(`${attrs.name}\u0000${attrs.value ?? "on"}`, text);
  }
  return out;
}
