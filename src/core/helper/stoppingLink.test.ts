import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { placedTaskFolders } from "@shared/work";
import { Type } from "typebox";
import { describe, expect, it, vi } from "vitest";
import {
  model,
  placed,
  png,
  sessionHostHooks,
  TASK,
} from "../../../tests/helpers/sessionHostWorld";
import { crewmateTool } from "../session/tools";
import { PlacedTasks } from "./placedTasks";

// Intent: INF-7442 reproduced a computer that runs work, stopping while a
// crewmate's tool call was in flight, keeping its link to the home open (the
// home kept placing work on it while every order was refused) and never
// finishing its stop. A stopping computer tells the home it is leaving and
// closes its link at once, and a tool call that ignores the stop holds the
// run no longer than its fixed limit.
vi.setConfig({ testTimeout: 60_000 });

sessionHostHooks();

/** Well under the stop's own limit: a stop this slow waited on the tool call. */
const PROMPT_MS = 5_000;

/** True once the promise settles, false if it is still pending after `ms`. */
const settlesWithin = (promise: Promise<unknown>, ms: number) =>
  new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    const done = () => {
      clearTimeout(timer);
      resolve(true);
    };
    promise.then(done, done);
  });

describe("a computer that runs work, stopping while a crewmate's tool call is in flight", () => {
  it("leaves the home and finishes its stop while the home holds the tool's request", async () => {
    const at = await placed();
    await at.open();
    const report = at.home.hold("inf:work:report");
    model([{ tools: [{ name: "report", args: { text: "Held at the home." } }] }]);
    await at.order("inf:session:prompt", [{ orderId: "rows:1", task: TASK, text: "Go." }]);
    await report.reached;

    const stopping = at.stopComputer();
    try {
      await expect.poll(() => at.connection().welcomedNow().work).not.toContain(at.deviceId);
      expect(await settlesWithin(stopping, PROMPT_MS), "the stop finished").toBe(true);
    } finally {
      report.open();
      await stopping;
    }
  });

  it("finishes its stop when the tool asks the home again after the stop began", async () => {
    const at = await placed();
    await at.open();
    const folders = placedTaskFolders(join(at.dataDir, "tasks"), TASK);
    writeFileSync(join(folders.evidence, "shot.png"), png());
    const picture = at.home.hold("inf:work:picture");
    model([
      {
        tools: [
          {
            name: "emit_card",
            args: {
              title: "One picture",
              body: `<img src="${join(folders.evidence, "shot.png")}" alt="shot">`,
            },
          },
        ],
      },
    ]);
    await at.order("inf:session:prompt", [{ orderId: "rows:1", task: TASK, text: "Show it." }]);
    await picture.reached;

    const tasks = new PlacedTasks(at.dataDir);
    const stopping = at.stopComputer();
    // The stop has begun: the turn's interrupted end is on disk, so the
    // card's own request after the picture waits for an event never sent.
    await expect
      .poll(() => tasks.outbox(TASK, 0).some((record) => record.event.type === "turn_ended"))
      .toBe(true);
    picture.open();
    expect(await settlesWithin(stopping, PROMPT_MS), "the stop finished").toBe(true);
    expect(at.connection().welcomedNow().work).not.toContain(at.deviceId);
  });

  it("ends its run at the limit when a tool call ignores the stop", async () => {
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });
    // A tool that hears nothing: neither its signal nor the link's close ends it.
    const stuck = crewmateTool({
      name: "stuck",
      label: "Stuck",
      description: "Run something that never ends.",
      parameters: Type.Object({}),
      bind: () => async () => {
        started();
        await released;
        return { text: "Done." };
      },
    });
    const letGoMs = 1_000;
    const at = await placed({ tools: [stuck], letGoMs });
    await at.open();
    model([{ tools: [{ name: "stuck", args: {} }] }]);
    await at.order("inf:session:prompt", [{ orderId: "rows:1", task: TASK, text: "Go." }]);
    await running;

    const startedAt = Date.now();
    const stopping = at.stopComputer();
    try {
      await expect.poll(() => at.connection().welcomedNow().work).not.toContain(at.deviceId);
      expect(await settlesWithin(stopping, letGoMs + PROMPT_MS), "the stop finished").toBe(true);
      expect(Date.now() - startedAt).toBeGreaterThanOrEqual(letGoMs);
    } finally {
      release();
      await stopping;
    }
  });
});
