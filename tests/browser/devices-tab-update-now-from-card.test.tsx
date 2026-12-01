import type { Card } from "@shared/cards";
import type { DeviceView } from "@shared/devices";
import {
  DEVICE_UPDATE_ACTIONS,
  type DeviceUpdateNudgeFacts,
  deviceUpdateCardId,
  deviceUpdateTitle,
} from "@shared/deviceUpdateNudge";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { ADDRESSES, AIR, MINI, STUDIO, unansweredOf } from "./devicesTab";
import { seededHome, subscribed } from "./freshHome";
import { answerStack } from "./stack";
import { openSize, openWindow } from "./window";

function letGoFacts(device: DeviceView): DeviceUpdateNudgeFacts {
  if (!device.otherVersion) throw new Error(`${device.name} is on this computer's version`);
  return {
    deviceId: device.id,
    name: device.name,
    user: device.user,
    onThisMac: device.onThisMac,
    remoteLogin: device.remoteLogin,
    other: device.otherVersion,
    letGo: ["Fix the footer"],
  };
}

// The update save limit (docs/devices.md, "Updating by itself"): once a
// computer's save let its update go, its card offers Update now, and the
// press asks that computer's update with no wait for its running work.
test("a let-go update card's Update now opens Devices and updates that computer with no wait", async () => {
  const facts = letGoFacts(MINI);
  const home = subscribed(await seededHome(facts));
  const bridge = fakeBridge(home);
  answerStack(bridge, home);
  const listed = home["inf:cards:list"] as Card[];
  const card = listed.find((each) => each.id === deviceUpdateCardId(MINI.id));
  const updateNow = card?.actions?.find((action) =>
    action.id.startsWith(`${DEVICE_UPDATE_ACTIONS.update}@`),
  );
  const opens = updateNow?.effect;
  if (!updateNow || opens?.kind !== "open")
    throw new Error("The seeded let-go card offers no Update now that opens Devices");
  // The core answers an open effect's press with the effect the window carries out.
  bridge.answer("inf:cards:act", { effect: opens });
  bridge.answer("inf:devices:list", () => [AIR, MINI, STUDIO]);
  bridge.answer("inf:devices:addresses", ADDRESSES);
  bridge.answer("inf:devices:sign-ins", []);
  bridge.answer("inf:devices:nearby", (watching) => ({
    state: watching ? "looking" : "off",
    user: null,
    macs: [],
  }));
  bridge.answer("inf:devices:update", () => MINI);
  await openSize();
  await openWindow(bridge);

  await userEvent.click(
    page
      .getByRole("region", { name: deviceUpdateTitle(facts), exact: true })
      .getByRole("button", { name: "Update now", exact: true }),
  );
  await expect
    .poll(() => bridge.requests("inf:devices:update"))
    .toEqual([[MINI.id, { now: true }]]);
  expect(unansweredOf(bridge)).toEqual([]);
});
