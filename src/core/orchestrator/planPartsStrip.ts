import { type DomNode, ELEMENT_TYPES, NON_COPY, textOf } from "@shared/cardHeadings";
import { type Said, type SaidPart, said, saidMark, saidPart } from "@shared/i18n/said";
import type { PlanPart } from "@shared/planParts";
import type { RequiredAction } from "@shared/requiredActions";
import { effectiveTaskPolicies } from "@shared/taskPolicies";
import { parseDocument } from "htmlparser2";
import type { TaskRecord } from "../storage/taskRecords";
import { needWaitsForMerge, partRepoId } from "../tasks/planChain";
import { escapeCardText } from "./cardText";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";

/**
 * When each part and step of a plan starts, drawn by the host at the start of
 * a plan card's body, under the "Steps only you can do" lead, from what the
 * card declares (docs/task-graph.md, "An approved plan's chain"; design skill
 * ResponseCard, "When each part starts"). A part starts when the graph's
 * ready query would start what start_plan files for it: every wait holds
 * until its work is done, which for change work is its merge, except that on
 * batched pull requests an approved need in the same project starts it at
 * that approval, once that need's own chain carries every other approved
 * need (`TaskGraph.approvedBase`). A step's card shows once every task it
 * waits on is done (`captainActionReady`). Each line is a saved fact
 * (`saidMark`), so the Mac and the phone word it in their own language. A
 * card that declares no parts gets no strip: the empty string.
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
  const repoOf = (part: PlanPart) => partRepoId(repos, part, planRepo);
  // Each row is numbered, so a part names another by its number.
  const named = (id: string) => ({ part: String([...byId.keys()].indexOf(id) + 1) });
  const policiesOf = (part: PlanPart) => {
    if (part.kind === "plan") return null;
    const repoId = repoOf(part);
    return effectiveTaskPolicies(
      { kind: "work", status: "open", shape: {} },
      repoId ? repos.get(repoId) : undefined,
    );
  };
  // What clears a wait on an existing task, read as the graph reads it.
  const taskDone = (ref: string): { said: SaidPart; change?: TaskRecord } => {
    const task = tasks.resolve(ref) as TaskRecord;
    if (task.delivery?.captainAction)
      return { said: saidPart("planNeedStepDone", { title: task.title }) };
    const words = { key: task.key || ref, title: task.title };
    if (!tasks.policiesOf(task)) return { said: saidPart("planNeedTaskDone", words) };
    return { said: saidPart("planNeedTaskMerged", words), change: task };
  };
  const list = (none: Said, one: (need: SaidPart) => Said, all: Said, needs: SaidPart[]): string =>
    needs.length === 0
      ? line(none)
      : needs.length === 1
        ? line(one(needs[0] as SaidPart))
        : `${line(all)}<ul>${needs.map((need) => `<li>${saidMark(need as Said)}</li>`).join("")}</ul>`;

  const partRows = parts.map((part, at) => {
    const repoId = repoOf(part);
    const batched = policiesOf(part)?.delivery.value === "queue-pr";
    const approvals: string[] = [];
    const needs = part.needs.map((need): SaidPart => {
      const step = steps.get(need.on);
      if (step) return saidPart("planNeedStepDone", { title: step.title });
      const other = byId.get(need.on);
      if (other) {
        if (!policiesOf(other)) return saidPart("planNeedPartDone", named(other.id));
        if (!batched || needWaitsForMerge(need, repoOf(other), repoId))
          return saidPart("planNeedPartMerged", named(other.id));
        approvals.push(other.id);
        return saidPart("planNeedPartApproved", named(other.id));
      }
      const { said: done, change } = taskDone(need.on);
      if (!change) return done;
      const words = { key: change.key || need.on, title: change.title };
      if (!batched || needWaitsForMerge(need, change.repoId ?? undefined, repoId)) return done;
      approvals.push(change.id);
      return saidPart("planNeedTaskApproved", words);
    });
    // The graph starts a part at one approval only, the one whose chain
    // carries the rest; with none such, all but one must merge first.
    const carried = approvals.some((base) =>
      approvals.every((other) => other === base || reaches(byId, repoOf, base, other)),
    );
    const starts = list(
      said("planPartStartsAtApproval"),
      (need) => said("planPartStartsAfter", { need }),
      said(
        approvals.length > 1 && !carried
          ? "planPartStartsAfterAllButOne"
          : "planPartStartsAfterAll",
      ),
      needs,
    );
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
    return row(part.id, String(at + 1), part.title, `${starts}${onlyIf}${plans}`);
  });

  const stepRows = [...steps.values()].map((step) => {
    const needs = step.prerequisites.map((ref): SaidPart => {
      const part = byId.get(ref);
      if (part)
        return policiesOf(part)
          ? saidPart("planNeedPartMerged", named(part.id))
          : saidPart("planNeedPartDone", named(part.id));
      return taskDone(ref).said;
    });
    return row(
      step.id,
      "",
      step.title,
      list(
        said("planStepAsksAtApproval"),
        (need) => said("planStepAsksAfter", { need }),
        said("planStepAsksAfterAll"),
        needs,
      ),
    );
  });
  return `<section class="inf-plan-parts" data-inf-plan-parts>${saidMark(said("planPartsLead"), "div", 'class="inf-plan-parts-k"')}<ol>${[...partRows, ...stepRows].join("")}</ol></section>`;
}

function row(id: string, number: string, title: string, lines: string): string {
  return `<li data-inf-plan-part="${escapeCardText(id)}"><span class="inf-plan-part-n">${number}</span><div><strong>${escapeCardText(title)}</strong>${lines}</div></li>`;
}

/**
 * Whether part `from` reaches part `to` through declared approved needs in
 * its own project: what a part started at approval is built on, so its
 * branch carries that work (`TaskGraph.carriedBy`).
 */
function reaches(
  parts: ReadonlyMap<string, PlanPart>,
  repoOf: (part: PlanPart) => string | undefined,
  from: string,
  to: string,
): boolean {
  const seen = new Set<string>();
  const walk = (id: string): boolean => {
    if (seen.has(id)) return false;
    seen.add(id);
    const part = parts.get(id);
    if (!part) return false;
    return part.needs.some((need) => {
      const other = parts.get(need.on);
      return (
        other !== undefined &&
        !needWaitsForMerge(need, repoOf(other), repoOf(part)) &&
        (need.on === to || walk(need.on))
      );
    });
  };
  return walk(from);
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
