import { describe, expect, it } from "vitest";
import { harness } from "../../../tests/helpers/taskBrowserStandIn";
import { TASK_BROWSER_IDLE_MS } from "./taskBrowsers";

/**
 * A crewmate's open refused at the four-browser limit is told it "opens once
 * one of them closes" (INF-7971's report): whichever way a browser on that
 * computer stops, the refused task's crewmate is woken once to open it again.
 */

const REFUSAL =
  "Four task browsers are already open on this computer, the most it runs at once. This task's opens once one of them closes: try again later, or carry on without it.";

const PAGE = { url: "http://localhost:5173/" };

type Free =
  | "crewmate stops it"
  | "captain presses Stop browser"
  | "its task closes"
  | "idle 30 minutes";

async function fillAndRefuseFifth() {
  const h = harness({ session: "run-1" });
  for (const task of ["t1", "t2", "t3", "t4"]) {
    await h.browsers.forTask(task).navigate(PAGE);
  }
  const fifth = await h.browsers.forTask("t5").navigate(PAGE);
  return { h, fifth };
}

async function free(h: ReturnType<typeof harness>, way: Free): Promise<void> {
  if (way === "crewmate stops it") await h.browsers.forTask("t1").close();
  if (way === "captain presses Stop browser") h.browsers.stopByCaptain("t1");
  if (way === "its task closes") h.browsers.closeTask("t1");
  if (way === "idle 30 minutes") h.fire(TASK_BROWSER_IDLE_MS);
}

describe("a browser open refused at the four-browser limit", () => {
  it("is refused in words that promise the open once one closes", async () => {
    const { h, fifth } = await fillAndRefuseFifth();
    expect(fifth.text).toBe(REFUSAL);
    expect(h.slotFree).toEqual([]);
  });

  for (const way of [
    "crewmate stops it",
    "captain presses Stop browser",
    "its task closes",
    "idle 30 minutes",
  ] as const) {
    it(`wakes its crewmate once a slot frees, and its open then works: ${way}`, async () => {
      const { h } = await fillAndRefuseFifth();
      await free(h, way);
      expect(h.slotFree).toEqual([
        { taskId: "t5", free: { once: "browser-slot-free:run-1:t5:1" } },
      ]);
      const again = await h.browsers.forTask("t5").navigate(PAGE);
      expect(again.text).toContain("Opened");
    });
  }

  it("wakes a crewmate refused again at the next stop, not before", async () => {
    const { h } = await fillAndRefuseFifth();
    await h.browsers.forTask("t6").navigate(PAGE);
    h.browsers.stopByCaptain("t1");
    // t5 takes the room first, so t6, woken by the same stop, is refused again.
    await h.browsers.forTask("t5").navigate(PAGE);
    const refusedAgain = await h.browsers.forTask("t6").navigate(PAGE);
    expect(refusedAgain.text).toBe(REFUSAL);
    expect(h.slotFree.map((wake) => wake.taskId)).toEqual(["t5", "t6"]);
    h.browsers.stopByCaptain("t2");
    expect(h.slotFree.map((wake) => wake.taskId)).toEqual(["t5", "t6", "t6"]);
    expect(h.slotFree[2]?.free.once).toBe("browser-slot-free:run-1:t6:3");
  });

  it("wakes nobody for a refused task that closed before the slot freed", async () => {
    const { h } = await fillAndRefuseFifth();
    h.browsers.closeTask("t5");
    h.browsers.stopByCaptain("t1");
    expect(h.slotFree).toEqual([]);
  });
});
