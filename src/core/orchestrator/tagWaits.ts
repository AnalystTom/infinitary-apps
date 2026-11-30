import { existsSync } from "node:fs";
import { TAG_LOOK_MINUTES } from "@shared/tagExpression";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskGraph } from "../tasks/taskGraph";
import { TaskService } from "../tasks/taskService";
import { fetchTagCommits, heldCommitTimes, holds, projectTags } from "../workspace/projectTags";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";

export const TAG_LOOK_MS = TAG_LOOK_MINUTES * 60 * 1000;

/** The tag that first holds a wait's merged work in one project. */
export type TagHolding = { repoId: string; project: string; tag: string };

/** What the tag waits reach of the supervisor beyond its options. */
export type TagWaitsHost = {
  now(): number;
  /** Start every queued task whose wait ended (`IdleLadder`'s ready sweep). */
  sweepGates(at: number): Promise<void>;
};

/**
 * The host's tag waits (docs/task-record.md, "A tag wait"; INF-7716's plan,
 * Part 1): a `tasks/task_tagged` rule or a tag-moment side-effect task waits
 * until one tag, optionally only one whose name matches a regular
 * expression, holds the merge commit of every merged part of the work it
 * names. The host answers that itself with git in the project's folder: it
 * lists origin's tags, fetches the commits of tags the folder lacks and
 * tests ancestry. It keeps no memory of tags it has seen, so every look
 * works the answer out again and a tag that came while the app was closed
 * is found at the first look.
 */
export class TagWaits {
  private looking = false;

  constructor(
    private readonly options: Pick<CrewSupervisorOptions, "tasks" | "repos" | "workspace">,
    private readonly host: TagWaitsHost,
  ) {}

  /**
   * The tag in each project that first holds every merged part of the named
   * tasks, matching `expression` when one is given. Undefined while a named
   * task is open, while some merged part is in no such tag yet, and for
   * work with nothing merged, which no tag can ever hold.
   */
  async holding(
    named: readonly TaskRecord[],
    expression?: string,
  ): Promise<TagHolding[] | undefined> {
    if (named.length === 0 || named.some((task) => !TaskService.isClosed(task))) return undefined;
    const merged = named.flatMap((task) => this.options.tasks.graph.mergedWork(task));
    return this.holdingMerged(merged, expression);
  }

  private async holdingMerged(
    merged: readonly TaskRecord[],
    expression?: string,
  ): Promise<TagHolding[] | undefined> {
    if (merged.length === 0) return undefined;
    const byProject = new Map<string, Set<string>>();
    for (const task of merged) {
      const commit = task.delivery?.mergedSha;
      // A merge the record names no commit for can never be found in a tag.
      if (!task.repoId || !commit) return undefined;
      byProject.set(task.repoId, (byProject.get(task.repoId) ?? new Set()).add(commit));
    }
    const matches = new RegExp(expression?.trim() ?? "");
    const found: TagHolding[] = [];
    for (const [repoId, commits] of byProject) {
      const repo = this.options.repos.get(repoId);
      if (!repo || !existsSync(repo.path)) return undefined;
      const tag = await this.firstTag(repo.path, [...commits], matches);
      if (!tag) return undefined;
      found.push({ repoId, project: repo.name, tag });
    }
    return found;
  }

  /**
   * The earliest tag, by its commit's time, whose name matches and whose
   * history holds every commit of `commits`.
   */
  private async firstTag(
    folder: string,
    commits: readonly string[],
    matches: RegExp,
  ): Promise<string | undefined> {
    const tags = (await projectTags(folder)).filter((tag) => matches.test(tag.name));
    if (tags.length === 0) return undefined;
    const all = [...commits, ...tags.map((tag) => tag.commit)];
    let times = await heldCommitTimes(folder, all);
    const unfetched = tags.filter((tag) => !times.has(tag.commit)).map((tag) => tag.name);
    if (unfetched.length) {
      await this.options.workspace.oneFetchAtATime(folder, () =>
        fetchTagCommits(folder, unfetched),
      );
      times = await heldCommitTimes(folder, all);
    }
    // A merge commit the folder still lacks is in no tag it holds.
    if (commits.some((commit) => !times.has(commit))) return undefined;
    const present = tags
      .filter((tag) => times.has(tag.commit))
      .sort(
        (a, b) =>
          (times.get(a.commit) ?? 0) - (times.get(b.commit) ?? 0) || a.name.localeCompare(b.name),
      );
    found: for (const tag of present) {
      for (const commit of commits) if (!(await holds(folder, commit, tag.commit))) continue found;
      return tag.name;
    }
    return undefined;
  }

  /**
   * One look, every `TAG_LOOK_MS` on the host's tick, over the open
   * tag-moment side-effect tasks whose waits all finished: each one whose
   * merged work a matching tag now holds is marked so in the graph, which
   * then lets the ready sweep start it. Only those tasks' projects are read.
   */
  async look(): Promise<void> {
    if (this.looking) return;
    this.looking = true;
    try {
      const graph = this.options.tasks.graph;
      const tagged = new Map<string, ReadonlySet<string>>();
      for (const record of this.options.tasks.listOpen()) {
        if (!TaskGraph.startsAtTag(record)) continue;
        if (graph.blockers(record.id).some((wait) => !TaskService.blockerCleared(wait))) continue;
        const merged = graph.mergedWaits(record);
        const holding = await this.holdingMerged(merged, record.shape?.side_effect_tag).catch(
          (caught) => {
            console.warn(
              `[crew] the tags for ${record.key || record.id} could not be read:`,
              caught,
            );
            return undefined;
          },
        );
        if (holding) tagged.set(record.id, new Set(merged.map((task) => task.id)));
      }
      graph.holdTagged(tagged);
      if (tagged.size > 0) await this.host.sweepGates(this.host.now());
    } finally {
      this.looking = false;
    }
  }
}
