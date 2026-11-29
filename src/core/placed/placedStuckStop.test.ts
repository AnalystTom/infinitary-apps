/**
 * A work computer stuck halfway through stopping keeps its link to the home
 * open while refusing every order with "This computer is stopping.". The
 * captain's move of its task, approved to leave its work behind, goes from
 * the commit this Mac holds instead of waiting silently, and a move asked
 * without that yes says, past its bound, that the computer answers nothing
 * (docs/helper.md, "Moving a task off a computer that is out of reach").
 *
 * Intent: INF-7443's reproduction report - an approved leave-behind move off
 * a connected computer that answers nothing waited for hours with no word,
 * the same contact, after a home restart, and with a turn under way there.
 *
 * The computer's stop is held at its conversations' close, the step
 * `run.ts`'s `end` waits on before `link.close()`, so `stopped` is set there
 * (every order refused) while the link stays connected.
 */
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { describe, expect, it, vi } from "vitest";
import {
  adoptHere,
  api,
  computerAccount,
  feed,
  gate,
  gitProject,
  MODEL,
  model,
  PROVIDER,
  placedWorldHooks,
  stops,
  world,
} from "../../../tests/helpers/placedWorld";
import { SessionHost } from "../helper/sessionHost";
import { git } from "../workspace/git";

vi.setConfig({ testTimeout: 30_000 });

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

let ahead = 0;
const now = () => Date.now() + ahead;
placedWorldHooks({
  now,
  reset: () => {
    ahead = 0;
  },
});

const HOURS = 60 * 60 * 1000;

async function stuckStopping(options: { restartHome: boolean; turnRunning?: boolean }) {
  const project = await gitProject();
  const at = await world(() => project.forge(Buffer.from("")), {
    runsHere: true,
    signedInTo: [computerAccount("acct_placed_there", PROVIDER)],
    served: [{ accountId: "acct_placed_there", models: [{ provider: PROVIDER, id: MODEL }] }],
  });
  let home = at.home();
  const { repo } = await adoptHere(home.repos, project.home);
  model([{ text: "Started on the footer." }]);
  await at.start("t-stuck", "Make the footer blue.", repo.id);
  const there = at.folders("t-stuck").work;
  await expect.poll(() => home.tasks.get("t-stuck")?.activity).toBe("idle");
  // Its turn's end brought its branch home: the commit a leave-behind move continues from.
  await expect
    .poll(() => home.tasks.get("t-stuck")?.shape?.home_copy?.sha)
    .toBe(await git(there, ["rev-parse", "HEAD"]));
  const held = home.tasks.get("t-stuck")?.shape?.home_copy?.sha ?? "";
  if (options.turnRunning) {
    // A second turn there, its model answer held, so the turn is under way when the stop starts.
    const answer = gate();
    stops.push(() => answer.open());
    model([{ text: "Now the header.", held: answer.held }]);
    const asked = api.requests.length;
    await home.supervisor.steer.steerCrewmate("t-stuck", "Now do the header too.");
    await expect.poll(() => api.requests.length).toBeGreaterThan(asked);
  }

  // The computer starts stopping and its stop never finishes.
  const stuck = gate();
  const close = SessionHost.prototype.close;
  const holding = vi
    .spyOn(SessionHost.prototype, "close")
    .mockImplementation(async function (this: SessionHost) {
      await stuck.held;
      return close.call(this);
    });
  // Runs before the world's own stops (they run newest first), so the stop can finish.
  stops.push(() => {
    stuck.open();
    holding.mockRestore();
  });
  void at.running()?.stop();
  await expect
    .poll(() => home.devices.ask(at.deviceId, "inf:session:roster", []).catch((e) => String(e)))
    .toContain("This computer is stopping.");

  if (options.restartHome) {
    // The home restarts meanwhile; the computer's link, never closed, dials it again.
    await at.restartHome();
    home = at.home();
  }
  await expect.poll(() => home.devices.inReach(at.deviceId), { timeout: 10_000 }).toBe(true);
  return { at, home, held };
}

const MINUTES = 60 * 1000;

async function tick(home: Awaited<ReturnType<typeof stuckStopping>>["home"], by: number) {
  ahead += by;
  await home.supervisor.moves.driveComputerMoves();
  await home.supervisor.watch.sweepGates(now());
}

const leaveBehind = (home: Awaited<ReturnType<typeof stuckStopping>>["home"]) =>
  home.supervisor.moves.requestComputerMove("t-stuck", RUNS_ON_THIS_MAC, "captain", [], true);

describe("a leave-behind move off a connected computer that refuses every order", () => {
  for (const [restartHome, turnRunning] of [
    [false, false],
    [true, false],
    [false, true],
  ] as const)
    it(`goes from the commit this Mac holds (${restartHome ? "after a home restart" : "same contact"}${turnRunning ? ", a turn under way" : ""})`, async () => {
      const { home, held } = await stuckStopping({ restartHome, turnRunning });
      const asked = await leaveBehind(home);
      expect(asked.ok).toBe(true);
      // The answer comes before the move lands and says so.
      expect(asked.text).toContain("it has not moved yet");
      expect(asked.text).toContain(`commit ${held.slice(0, 7)}`);
      expect(home.tasks.get("t-stuck")?.shape?.computer_move?.away?.head).toBe(held);
      await tick(home, MINUTES);
      await expect.poll(() => home.tasks.get("t-stuck")?.deviceId ?? null).toBeNull();
      await expect.poll(() => home.tasks.get("t-stuck")?.shape?.computer_move).toBeUndefined();
    });

  it("says past its bound that a move asked without leaving behind cannot go on, then goes on the captain's yes", async () => {
    const { at, home, held } = await stuckStopping({ restartHome: false, turnRunning: true });
    const asked = await home.supervisor.moves.requestComputerMove(
      "t-stuck",
      RUNS_ON_THIS_MAC,
      "captain",
    );
    expect(asked.ok).toBe(true);
    expect(asked.text).toContain("it has not moved yet");
    await tick(home, 5 * MINUTES);
    const early = home.tasks.get("t-stuck");
    expect(early?.shape?.computer_move?.problem).toBeUndefined();
    expect(early?.deviceId).toBe(at.deviceId);

    await tick(home, 15 * MINUTES);
    await expect
      .poll(() => home.tasks.get("t-stuck")?.shape?.computer_move?.problem)
      .toBe("Mac mini is connected but answers nothing it is asked, so the move cannot go on there");
    const record = home.tasks.get("t-stuck");
    if (!record) throw new Error("no task");
    expect(home.supervisor.moves.computerMoveFacts(record).computerMove?.leftBehind).toContain(
      held.slice(0, 7),
    );
    expect(home.tasks.timeline("t-stuck").map((event) => event.text)).toContain(
      "Mac mini is connected but answers nothing it is asked, so the move cannot go on there; it can move without what only Mac mini holds, on the captain's yes, or the move can be cancelled",
    );

    expect((await leaveBehind(home)).ok).toBe(true);
    await tick(home, MINUTES);
    await expect.poll(() => home.tasks.get("t-stuck")?.deviceId ?? null).toBeNull();
  });
});
