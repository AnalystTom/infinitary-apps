import { expect, test } from "@playwright/test";
import { Scheduler } from "../../src/core/orchestrator/scheduler";
import { openDatabase } from "../../src/core/storage/db";
import { ScheduleStore } from "../../src/core/storage/scheduleStore";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { askFirstmate } from "./lastTurn";
import { launchApp } from "./launch";
import { APP_CATALOG_PROMPT_MARKER } from "./mockProvider";
import { settingsSection } from "./settings";
import { pressKey } from "./windowKeys";

/**
 * A rule's standing answers to offers to start work (INF-7712's approved
 * plan, part 3; docs/automation.md, "Standing answers to offers to start
 * work"): one typed answer per rule and kind, reproduce or plan, the one
 * new saved setting.
 *
 * - Promised result: in Settings → Automation the captain picks Start it
 *   for reproducing a bug on an intake rule's Setup and saves; the rule
 *   keeps that answer and leaves planning an idea asking. Asked, the first
 *   mate sets planning to File it for later through the same catalog line,
 *   and the Setup shows both answers.
 * - Data: one daily intake rule the captain asked for, saved through the
 *   core's own `Scheduler` before the launch.
 * - Completion signal: the rule as the app reads it, and the Setup's
 *   selects.
 * - Platform prerequisites: none beyond the hermetic launcher and its
 *   stand-in model, which runs a catalog change on the captain's words.
 * - Shared resources: none; its own userData and HOME.
 */

const INTAKE = "Outside intake";

test("a rule's standing answers to offers to start work are set in Settings and by the first mate, and read back on its Setup", async () => {
  const userDataDir = scratchDir("infinitary-automation-standing-");
  const db = openDatabase(userDataDir);
  const scheduler = new Scheduler({
    store: new ScheduleStore(db),
    notify: () => null,
    broadcastEvent: () => {},
  });
  const rule = scheduler.create(
    { kind: "daily", hour: 9, minute: 0, timeZone: "America/Los_Angeles" },
    "Run a round of outside intake for meter: read new issues and propose replies and work.",
    true,
    INTAKE,
  );
  db.close();
  const app = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { page } = app;
    const answers = () =>
      page.evaluate(async (id) => {
        const list = await window.infinitary.automation.list();
        return list.rules.find((one) => one.id === id)?.standingStarts ?? {};
      }, rule.id);
    const openSetup = async () => {
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByRole("tab", { name: "Automation", exact: true }).click();
      const tab = settingsSection(page, "automation");
      await pressKey(
        tab.locator(`[data-automation-row="${rule.id}"]`).getByRole("button").first(),
        "Enter",
      );
      const form = tab.getByRole("form", { name: m.settingsAutomationSetup() });
      await expect(form).toBeVisible();
      return form;
    };

    let form = await openSetup();
    const reproduce = form.getByLabel(m.settingsAutomationStandingReproduce(), { exact: true });
    const plan = form.getByLabel(m.settingsAutomationStandingPlan(), { exact: true });
    await expect(reproduce).toHaveValue("");
    await reproduce.selectOption({ label: m.settingsAutomationStandingStart() });
    await pressKey(
      form.getByRole("button", { name: m.settingsAutomationSave(), exact: true }),
      "Enter",
    );
    await expect.poll(answers).toEqual({ reproduce: "start" });
    await expect(plan).toHaveValue("");
    await page.keyboard.press("Escape");

    await askFirstmate(
      page,
      APP_CATALOG_PROMPT_MARKER +
        JSON.stringify({
          action: "automation-edit",
          value: { id: rule.id, standingStarts: { reproduce: "start", plan: "later" } },
        }),
    );
    await expect.poll(answers).toEqual({ reproduce: "start", plan: "later" });

    form = await openSetup();
    await expect(
      form.getByLabel(m.settingsAutomationStandingReproduce(), { exact: true }),
    ).toHaveValue("start");
    await expect(form.getByLabel(m.settingsAutomationStandingPlan(), { exact: true })).toHaveValue(
      "later",
    );
  } finally {
    await app.close();
  }
});
