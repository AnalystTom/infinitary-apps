/**
 * The host's tag waits (docs/task-record.md, "A tag wait"; INF-7716's
 * approved plan, Part 1, "Wait on a tag"). Each case builds real git: a bare
 * origin, an upstream clone where work merges and tags are made and pushed,
 * and the project's folder, which never fetches main, so the app's own tag
 * fetch is what brings each merge in. Tags are named like this project's
 * own: v0.8.14-alpha.88 for a desktop alpha, phone-v0.24.0 for a phone build.
 */

import { execFileSync } from "node:child_process";
import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it, vi } from "vitest";
import { fakeCrewmate, setup } from "../../../tests/helpers/crewHarness";
import { freshDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { ScheduleStore } from "../storage/scheduleStore";
import { queueWaitOf } from "../tasks/queueWait";
import { seedTask } from "../tasks/seedTask";
import { seedProject } from "../workspace/seedProject";
import { WorkspaceService } from "../workspace/workspaceService";
import { Scheduler } from "./scheduler";
import { TagWaits } from "./tagWaits";
import { TASK_EVENTS_ID, TASK_TAGGED_EVENT, withTaskEvents } from "./taskEvents";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const IDENTITY = ["-c", "user.name=Test", "-c", "user.email=test@localhost"];
const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-C", dir, ...IDENTITY, ...args], { encoding: "utf8" }).trim();

/** Project shop with its origin, an upstream clone that merges and tags, and its folder. */
function shop() {
  const crewmate = fakeCrewmate();
  const h = setup(crewmate, { realWorkspace: true });
  const origin = scratchDir("infinitary-tag-origin-");
  git(origin, "init", "--bare", "--initial-branch=main");
  const upstream = scratchDir("infinitary-tag-upstream-");
  git(upstream, "clone", "--quiet", origin, ".");
  git(upstream, "commit", "--allow-empty", "-m", "init");
  git(upstream, "push", "--quiet", "origin", "HEAD:main");
  const folder = scratchDir("infinitary-tag-folder-");
  git(folder, "clone", "--quiet", "--no-tags", origin, ".");
  seedProject(h.db, { id: "shop", name: "shop", path: folder, origin, delivery: "direct-pr" });

  /** A merge on origin's main, recorded as the task's merge commit, and the task closed merged. */
  const merge = (id: string, title: string, parent?: string) => {
    git(upstream, "commit", "--allow-empty", "-m", title);
    git(upstream, "push", "--quiet", "origin", "HEAD:main");
    seedTask(h.tasks, {
      id,
      title,
      status: "queued",
      startPolicy: "on-request",
      repoId: "shop",
      ...(parent ? { parentId: parent } : {}),
    });
    seedDelivery(h.tasks, id, { mergedSha: git(upstream, "rev-parse", "HEAD") });
    h.tasks.close(id, { status: "done", reason: "merged", actor: "host" });
  };
  /** A tag at upstream's main as it stands, annotated as a release run makes one, pushed to origin. */
  const tag = (name: string) => {
    git(upstream, "tag", "-a", name, "-m", name);
    git(upstream, "push", "--quiet", "origin", `refs/tags/${name}`);
  };
  const notify = vi.fn();
  const scheduler = new Scheduler({
    store: new ScheduleStore(freshDatabase()),
    notify,
    broadcastEvent: () => {},
    now: () => Date.now(),
    events: withTaskEvents(h.tasks, undefined, h.supervisor.inPlaceWork.tagWaits),
  });
  const wait = (filter: Record<string, string>) =>
    scheduler.create(
      { kind: "event", integration: TASK_EVENTS_ID, event: TASK_TAGGED_EVENT, filter },
      "Tell the issue which tag holds the fix.",
      true,
    );
  /** The rule looks now, as on its five-minute tick; the summaries of each run it fired. */
  const look = async () => {
    scheduler.lookNow(TASK_EVENTS_ID);
    await scheduler.settled();
    return notify.mock.calls.map(([wake]) => JSON.stringify(wake));
  };
  return { ...h, crewmate, folder, upstream, merge, tag, scheduler, wait, look, notify };
}

describe("a tag wait (INF-7716 Part 1)", () => {
  // Plan: "It fires once when, for every named task, every merged part has its merge
  // commit in the history of one tag matching the expression; the event names that tag."
  it("fires once a matching tag holds the merge, names that tag, and never before or twice", async () => {
    const h = shop();
    h.tag("v0.8.14-alpha.87");
    h.merge("fix", "Fix the negative reading");
    h.wait({ tasks: "fix", tag: "^v[0-9]" });
    expect(await h.look()).toEqual([]);

    h.tag("v0.8.14-alpha.88");
    const fired = await h.look();
    expect(fired).toHaveLength(1);
    expect(fired[0]).toContain("reached tag v0.8.14-alpha.88 in shop");
    expect(fired[0]).not.toContain("alpha.87");

    h.tag("v0.8.14-alpha.89");
    expect(await h.look()).toHaveLength(1);
  });

  // Plan tests: "a phone-v0.24.0 tag does not fire a ^v[0-9] wait".
  it("leaves a tag of another kind out, and with no expression takes the first tag of any kind", async () => {
    const h = shop();
    h.merge("fix", "Fix the negative reading");
    h.tag("phone-v0.24.0");
    h.wait({ tasks: "fix", tag: "^v[0-9]" });
    expect(await h.look()).toEqual([]);

    h.wait({ tasks: "fix" });
    const any = await h.look();
    expect(any).toHaveLength(1);
    expect(any[0]).toContain("reached tag phone-v0.24.0 in shop");

    h.tag("v0.8.15-alpha.1");
    const desktop = await h.look();
    expect(desktop).toHaveLength(2);
    expect(desktop[1]).toContain("reached tag v0.8.15-alpha.1 in shop");
  });

  // Plan: "An expression that does not compile is refused when the wait is made."
  it("refuses an expression that does not compile and a key that names no task, saving nothing", () => {
    const h = shop();
    h.merge("fix", "Fix the negative reading");
    expect(() => h.wait({ tasks: "fix", tag: "^v[0-9" })).toThrow(
      'The tag expression "^v[0-9" is not a regular expression',
    );
    expect(() => h.wait({ tasks: "fix, INF-404404" })).toThrow('No task is named "INF-404404"');
    expect(() => h.wait({ tag: "^v[0-9]" })).toThrow("Name the Tasks for this event.");
    expect(h.scheduler.rules()).toEqual([]);
    expect(h.wait({ tasks: "fix", tag: "^v\\d+\\.\\d+\\.\\d+$" }).state).toBe("enabled");
  });

  // Plan: "a parent waits for all its merged parts"; "A part closed with nothing merged adds nothing."
  it("waits on a parent until one tag holds every merged part, a dropped part adding nothing", async () => {
    const h = shop();
    seedTask(h.tasks, { id: "move", title: "Move the meter", status: "queued", repoId: "shop" });
    h.merge("move-1", "Move the reader", "move");
    h.tag("v0.8.14-alpha.88");
    h.merge("move-2", "Move the writer", "move");
    seedTask(h.tasks, {
      id: "move-3",
      title: "Move the docs",
      status: "queued",
      repoId: "shop",
      parentId: "move",
    });
    h.tasks.close("move-3", { status: "dropped", reason: "cancelled", actor: "host" });
    h.tasks.close("move", { status: "done", reason: "finished", actor: "host" });
    h.wait({ tasks: "move", tag: "^v[0-9]" });
    expect(await h.look()).toEqual([]);

    h.tag("v0.8.14-alpha.89");
    const fired = await h.look();
    expect(fired).toHaveLength(1);
    expect(fired[0]).toContain("reached tag v0.8.14-alpha.89 in shop");
  });

  // Plan: "It keeps no memory of seen tags: a tag that arrived while the app was closed fires
  // its wait at the first look."
  it("fires at the first look after a restart for a tag that came while nothing was reading", async () => {
    const h = shop();
    h.merge("fix", "Fix the negative reading");
    h.tag("v0.8.14-alpha.88");
    // The app starts again: a new tag reader and a new scheduler over the same record and folder.
    const reader = new TagWaits(
      { tasks: h.tasks, repos: h.repos, workspace: new WorkspaceService(h.paths) },
      { now: () => Date.now(), sweepGates: async () => {} },
    );
    const notify = vi.fn();
    const scheduler = new Scheduler({
      store: new ScheduleStore(freshDatabase()),
      notify,
      broadcastEvent: () => {},
      now: () => Date.now(),
      events: withTaskEvents(h.tasks, undefined, reader),
    });
    scheduler.create(
      {
        kind: "event",
        integration: TASK_EVENTS_ID,
        event: TASK_TAGGED_EVENT,
        filter: { tasks: "fix" },
      },
      "Tell the issue which tag holds the fix.",
      true,
    );
    scheduler.lookNow(TASK_EVENTS_ID);
    await scheduler.settled();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(notify.mock.calls[0]?.[0])).toContain("reached tag v0.8.14-alpha.88");
  });
});

describe("a tag-moment side-effect task (INF-7716 Part 1)", () => {
  // Plan: "A side-effect task's moment release becomes tag with the same optional expression."
  it("stays unstarted, saying it waits for a tag, until the watcher sees a matching tag hold its waits", async () => {
    const h = shop();
    h.merge("fix", "Fix the negative reading");
    seedTask(h.tasks, {
      id: "tell-item",
      title: "Tell the issue how the fix ended",
      status: "queued",
      startPolicy: "when-ready",
      repoId: "shop",
      blockedBy: ["fix"],
      shape: {
        kind: "unclear",
        side_effect: true,
        side_effect_moment: "tag",
        side_effect_tag: "^v[0-9]",
      },
    });
    const status = () => h.tasks.get("tell-item")?.status;
    const waitLine = () => {
      const record = h.tasks.get("tell-item");
      if (!record) throw new Error("the side-effect task is gone");
      const graph = h.tasks.graph;
      return (
        queueWaitOf(
          record,
          graph.blockers(record.id),
          graph.linksTo(record.id),
          [],
          false,
          graph.awaitingRelease(record),
          graph.awaitingTag(record),
        )?.line ?? ""
      );
    };

    await h.supervisor.inPlaceWork.tagWaits.look();
    await h.supervisor.watch.sweepGates(Date.now());
    expect(status()).toBe("open");
    expect(waitLine()).toContain(m.taskQueueWaitTag({ tasks: h.tasks.get("fix")?.key ?? "" }));

    h.tag("phone-v0.24.0");
    await h.supervisor.inPlaceWork.tagWaits.look();
    await h.supervisor.watch.sweepGates(Date.now());
    expect(status()).toBe("open");

    h.tag("v0.8.15-alpha.1");
    // The look itself runs the ready sweep, which starts it.
    await h.supervisor.inPlaceWork.tagWaits.look();
    expect(status()).toBe("active");
    await vi.waitFor(() =>
      expect(h.crewmate.promptCalls.join("\n")).toContain(
        "Its moment is a tag: Infinitary started this task once one of the project's tags whose name matches the regular expression ^v[0-9] held every merged wait",
      ),
    );
  });
});
