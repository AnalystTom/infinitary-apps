import { deviceLabel } from "@shared/devices";
import { RESTART_SAVE_MS } from "@shared/workUpdate";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HOME_APP, stops, world } from "../../../tests/helpers/computerUpdateWorld";
import { deferred } from "../../../tests/helpers/deferred";
import { CONTRACT_CHANGES } from "../connection/contractChanges";

/**
 * Restart Infinitary on a computer that runs work (docs/devices.md,
 * "Restarting"), the captain's ask on INF-7554: from the home's list
 * (`Computers.restart`) over the real pairing and connection, to the work
 * mode's own run on the other side (`startHelper`), which answers the
 * restart order and ends. The background that starts a run again is this
 * test: once a run ends restarted, it starts the next one, as launchd would.
 */

// Integration budget (docs/test-cohorts.md): real TLS on loopback, the
// slowest case under a second on an Apple silicon Mac; a poll waits for a
// computer that crosses the connection and starts again.
vi.setConfig({ testTimeout: 10_000 });

afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
});

const builder = { name: "Mac mini", user: "builder", onThisMac: true };
const label = deviceLabel(builder);

describe("restarting Infinitary on a computer that runs work", () => {
  it("saves its crew's work, asks its run to restart over the connection, reads restarting, and is done once it says hello again", async () => {
    const save = deferred<"saved">();
    const at = await world({ pauseTasks: () => save.promise });
    const before = at.start({ appVersion: HOME_APP });
    await expect.poll(() => at.view()?.inReach).toBe(true);

    const restarting = at.computers.restart(at.deviceId);
    // From its crew's pause it reads restarting, and its run is not asked yet.
    await expect.poll(() => at.view()?.restarting).toBe(true);
    expect(at.view()?.updating).toBe(true);
    expect(at.crew).toEqual([`paused ${at.deviceId}`]);
    save.resolve("saved");

    expect(await before.ended).toBe("restarted");
    // Its background starts it again, on the same version.
    at.start({ appVersion: HOME_APP });
    expect(await restarting).toEqual({ restarted: true, back: true });
    expect(at.crew).toEqual([`paused ${at.deviceId}`, `resumed ${at.deviceId}`]);
    expect(at.view()?.restarting).toBeUndefined();
    expect(at.view()?.updating).toBeUndefined();
    expect(at.notes()).toEqual([
      `Restarting Infinitary on ${label}.`,
      `Infinitary on ${label} started again.`,
    ]);
    // Nothing of an update is said: the update card follows those lines alone.
    expect(at.said).toEqual([]);
  });

  it("goes on past a save that does not finish in a minute", async () => {
    // The minute's wait passes at once; every other wait keeps the clock's.
    const waits: number[] = [];
    const at = await world({
      pauseTasks: () => new Promise(() => {}),
      schedule: (ms, run) => {
        waits.push(ms);
        const timer = setTimeout(run, ms === RESTART_SAVE_MS ? 0 : ms);
        return () => clearTimeout(timer);
      },
    });
    const before = at.start({ appVersion: HOME_APP });
    await expect.poll(() => at.view()?.inReach).toBe(true);
    const restarting = at.computers.restart(at.deviceId);
    expect(await before.ended).toBe("restarted");
    expect(waits).toContain(RESTART_SAVE_MS);
    at.start({ appVersion: HOME_APP });
    expect(await restarting).toEqual({ restarted: true, back: true });
    expect(at.crew).toEqual([`paused ${at.deviceId}`, `resumed ${at.deviceId}`]);
  });

  it("lets the restart go with Restart later while its work is being saved, and its run goes on", async () => {
    const at = await world({
      pauseTasks: (_deviceId, pause) =>
        new Promise((resolve) => {
          pause.waiting(["Fix the login"]);
          pause.signal.addEventListener("abort", () => resolve("withdrawn"));
        }),
    });
    const before = at.start({ appVersion: HOME_APP });
    await expect.poll(() => at.view()?.inReach).toBe(true);
    const restarting = at.computers.restart(at.deviceId);
    await expect.poll(() => at.view()?.updateWork?.state).toBe("saving");
    expect(at.view()?.restarting).toBe(true);

    expect(at.computers.updateLater(at.deviceId)).toBe(true);
    expect(await restarting).toEqual({ letGo: true });
    expect(at.notes()).toEqual([
      `Restarting Infinitary on ${label}.`,
      `Infinitary on ${label} was not restarted, since you chose Restart later. Its work carries on.`,
    ]);
    expect(at.view()?.restarting).toBeUndefined();
    await before.stop();
    expect(await before.ended).toBe("stopped");
  });

  it("refuses one whose Infinitary has no restart order, as one to update instead, and asks nothing there", async () => {
    const at = await world();
    const before = at.start({
      appVersion: HOME_APP,
      changes: CONTRACT_CHANGES.names.filter((name) => name !== "work-restart"),
    });
    await expect.poll(() => at.view()?.inReach).toBe(true);

    const answer = await at.computers.restart(at.deviceId);
    expect(answer).toMatchObject({ refused: "update-instead" });
    expect(at.notes()).toEqual([
      `Infinitary on ${label} is too old to restart from here.`,
      "Update it instead: updating starts it again.",
    ]);
    expect(at.crew).toEqual([]);
    // Its run goes on.
    await before.stop();
    expect(await before.ended).toBe("stopped");
  });

  it("refuses a second restart while the first runs, and one out of reach", async () => {
    const save = deferred<"saved">();
    const at = await world({ pauseTasks: () => save.promise });
    expect(await at.computers.restart(at.deviceId)).toMatchObject({ refused: "out-of-reach" });

    const before = at.start({ appVersion: HOME_APP });
    await expect.poll(() => at.view()?.inReach).toBe(true);
    const first = at.computers.restart(at.deviceId);
    await expect.poll(() => at.view()?.restarting).toBe(true);
    expect(await at.computers.restart(at.deviceId)).toMatchObject({ refused: "busy" });
    save.resolve("saved");
    expect(await before.ended).toBe("restarted");
    at.start({ appVersion: HOME_APP });
    expect(await first).toEqual({ restarted: true, back: true });
  });
});
