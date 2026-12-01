import type { UpdateStatus } from "@shared/update";
import { describe, expect, it, vi } from "vitest";
import type { CoreDispatcherOptions } from "../dispatcher";
import type { OwnWindow } from "../ownWindow";
import { dispatcherHomeUpdates } from "./homeUpdateWiring";

// INF-7992's approved plan: a paired view's Update now, pressed once the
// update was let go, reaches the window beside this Mac's first mate as an
// install that waits for nothing, and a plain Update asks as it always has.
describe("a paired view's update of this Mac", () => {
  function wired() {
    const status: UpdateStatus = {
      currentVersion: "0.8.13",
      channel: "alpha",
      latestVersion: "0.8.14",
      updateAvailable: true,
      releaseUrl: null,
      upgradeCommand: "",
      install: { asksPassword: false, restarts: true },
      phase: "idle",
      letGo: { tasks: ["Fix the footer"] },
    };
    const ask = vi.fn(async (_asked: Parameters<OwnWindow["ask"]>[0]) => ({
      kind: "update" as const,
      status,
    }));
    const ownWindow = { open: () => true, ask } as unknown as OwnWindow;
    const handlers = dispatcherHomeUpdates({
      services: {
        updateChecker: { getStatus: async () => status },
        supervisor: { updates: { wouldStopHere: () => ["Fix the footer"] } },
        jobs: { runningCount: () => 0 },
        devices: { list: () => [] },
      },
      host: { macUpdates: {} },
      emit: () => {},
      ownWindow,
    } as unknown as CoreDispatcherOptions);
    const installs = () =>
      ask.mock.calls
        .map(([asked]) => asked)
        .filter((asked) => asked.kind === "update" && asked.step === "install");
    return { handlers, installs };
  }

  it("asks the window beside it to install with no wait on Update now", async () => {
    const { handlers, installs } = wired();
    await handlers["inf:home-update:install"]({ now: true });
    expect(installs()).toEqual([{ kind: "update", step: "install", now: true }]);
  });

  it("asks the window to install as before on a plain Update", async () => {
    const { handlers, installs } = wired();
    await handlers["inf:home-update:install"]();
    expect(installs()).toEqual([{ kind: "update", step: "install" }]);
  });
});
