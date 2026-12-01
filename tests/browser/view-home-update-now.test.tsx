import type { ThisMac } from "@shared/devices";
import type { HomeUpdate } from "@shared/homeUpdate";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { shown, unansweredOf } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/** This window controls the first mate on Mac mini, which answers its update from here. */
const VIEW: ThisMac = {
  role: "view",
  name: "Mac mini",
  address: "192.168.1.20",
  joinedAt: Date.now() - 3_600_000,
  contact: "in-reach",
  readOnly: null,
  heardAt: Date.now(),
  caughtUp: 0,
  homeUpdates: true,
};

/** Mac mini's update after its save's limit let it go, offered again with the work it waited for. */
const LET_GO: HomeUpdate = {
  version: "0.8.13",
  channel: "stable",
  offered: "0.8.14",
  step: "offered",
  waitingFor: [],
  stops: { tasks: ["Fix the footer"], jobs: 0 },
  problem: null,
  letGo: { tasks: ["Fix the footer"] },
};

// The update save limit on a paired Mac (docs/view.md, "Updating the first
// mate's computer"): once the home's save let its update go, the row offers
// Update now, and only its confirmation asks the home to install with no wait.
test("on a view, Update now asks the first mate's computer to install with no wait only once confirmed", async () => {
  const bridge = fakeBridge(freshHome());
  bridge.answer("inf:devices:this-mac", VIEW);
  bridge.answer("inf:home-update:status", () => LET_GO);
  bridge.answer("inf:home-update:install", () => ({ ...LET_GO, step: "starting" }));
  await openSize();
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: "Settings", exact: true }));
  await userEvent.click(page.getByRole("tab", { name: "General", exact: true }));

  await shown('[data-home-update="offered"]');
  await userEvent.click(page.getByRole("button", { name: "Update now", exact: true }));
  await shown("[data-home-update-confirm]");
  expect(bridge.requests("inf:home-update:install")).toEqual([]);

  await userEvent.click(page.getByRole("button", { name: "Update now", exact: true }));
  await expect.poll(() => bridge.requests("inf:home-update:install")).toEqual([[{ now: true }]]);
  expect(unansweredOf(bridge)).toEqual([]);
});
