/**
 * The idle form of the detach order on a computer that runs work
 * (`idle-let-go.md`; the approved plan of INF-7775, part A): the home asks a
 * waiting crewmate's Claude client to go, and the computer decides from its
 * live session, so background work the client still runs there is never cut.
 */
import type { PlacedSpec } from "@shared/work";
import { describe, expect, it } from "vitest";
import { scriptedClaudeWorld } from "../../../tests/helpers/scriptedClaudeContract";
import { placed, sessionHostHooks, TASK } from "../../../tests/helpers/sessionHostWorld";
import { PlacedTasks } from "./placedTasks";

sessionHostHooks();

describe("the idle detach order", () => {
  it("keeps a client that runs background work, and lets it go once that work is over", async () => {
    const claude = await scriptedClaudeWorld();
    const at = await placed({ claude });
    const spec: PlacedSpec = { ...at.spec, binding: { backend: "claude" }, model: claude.model };
    const tasks = new PlacedTasks(at.dataDir);
    const idleDetach = (round: number) =>
      at.order("inf:session:detach", [{ orderId: `detach:${round}`, task: TASK, idle: true }]);
    try {
      claude.answer({ text: "The suite runs in the background." });
      await at.order("inf:session:open", [{ orderId: "open:1", task: TASK, spec }]);
      await at.order("inf:session:prompt", [
        { orderId: "prompt:1", task: TASK, text: "Run the suite in the background." },
      ]);
      await at.ended(1);
      claude.listBackgroundTasks([{ id: "bybac1mss", description: "Run the long suite" }]);
      await expect.poll(() => tasks.jobs(TASK).length).toBe(1);

      expect(await idleDetach(1)).toEqual({ ok: true, letGo: false });
      expect(claude.released()).toBe(false);
      expect(tasks.jobs(TASK).map((job) => job.exit)).toEqual([undefined]);

      claude.listBackgroundTasks([]);
      await expect.poll(() => tasks.jobs(TASK).every((job) => job.exit !== undefined)).toBe(true);
      expect(await idleDetach(2)).toEqual({ ok: true, letGo: true });
      expect(claude.released()).toBe(true);
    } finally {
      if (!claude.released()) claude.endClient();
    }
  });
});
