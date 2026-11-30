import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { Scheduler } from "../../src/core/orchestrator/scheduler";
import { openDatabase } from "../../src/core/storage/db";
import { ScheduleStore } from "../../src/core/storage/scheduleStore";
import * as m from "../../src/shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { seedGitHubSignIn, startGitHubStub } from "./githubStub";
import { askFirstmate } from "./lastTurn";
import { launchApp } from "./launch";
import { APP_CATALOG_PROMPT_MARKER } from "./mockProvider";
import { seedProject } from "./projectSeed";
import {
  STANDING_PLAN,
  STANDING_REPRODUCE,
  STANDING_ROUND,
  standingRoundFirstmate,
  standingRoundReader,
} from "./scenarios/standingStarts";
import { settingsSection } from "./settings";
import { showCard } from "./stack";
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
 *   A run of a rule that answers Start it for reproducing a bug files its
 *   reader's reproduce step and starts it with no card, while its plan, a
 *   kind the rule leaves asking, waits as a Build row on the reader's
 *   approval card.
 * - Completion signal: the rule as the app reads it, and the Setup's
 *   selects; the board's tasks, the approval card's rows and what the
 *   reader heard.
 * - Platform prerequisites: none beyond the hermetic launcher and its
 *   stand-in model, which runs a catalog change on the captain's words and
 *   scripts the round's first mate and reader; the GitHub stand-in serves
 *   meterlab's open issue.
 * - Not proven here: a real model proposing the steps; the reader is scripted.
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

const git = (...args: string[]) => execFileSync("git", args, { stdio: "pipe" }).toString().trim();

async function taskTitled(page: Page, title: string) {
  return (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
    (one) => one.title === title,
  );
}

test("a rule's run files its reader's reproduce step with no card on Start it, and its plan still asks on the reader's card", async () => {
  test.setTimeout(4 * 60_000);
  const userDataDir = scratchDir("infinitary-automation-standing-run-");
  const origin = "https://github.com/octo/meterlab.git";
  const bare = join(userDataDir, "github-meterlab.git");
  git("init", "--bare", "--initial-branch=main", bare);
  const meterlab = join(userDataDir, "meterlab");
  git("init", "--initial-branch=main", meterlab);
  git("-C", meterlab, "config", "user.name", "Test");
  git("-C", meterlab, "config", "user.email", "test@localhost");
  git("-C", meterlab, "commit", "--allow-empty", "-m", "init");
  git("-C", meterlab, "remote", "add", "origin", origin);
  git("-C", meterlab, "config", `url.${bare}.insteadOf`, origin);
  git("-C", meterlab, "push", "origin", "HEAD:refs/heads/main");
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-meterlab",
    path: meterlab,
    name: "meterlab",
    setupKind: "clone",
    origin,
    runsOn: null,
    delivery: "direct-pr",
    rigor: "quick",
    addedAt: 1,
  });
  const store = new ScheduleStore(db);
  const scheduler = new Scheduler({ store, notify: () => null, broadcastEvent: () => {} });
  const rule = scheduler.create(
    { kind: "daily", hour: 9, minute: 0, timeZone: "America/Los_Angeles" },
    STANDING_ROUND.prompt,
    true,
    INTAKE,
    "repo-meterlab",
    { standingStarts: { reproduce: "start" } },
  );
  // Missed while the app was closed, so the start's one catch-up runs it.
  store.setNextFire(rule.id, Date.now() - 60_000);
  db.close();
  seedGitHubSignIn(userDataDir);
  const github = await startGitHubStub();
  github.setProjects([
    { fullName: "octo/meterlab", private: true, updatedAt: "2026-09-22T10:00:00Z" },
  ]);
  const app = await launchApp({
    withMockProvider: true,
    scenarios: [standingRoundFirstmate, standingRoundReader],
    userDataDir,
    env: github.env,
  });
  try {
    const { page } = app;
    // The reproduce step is filed and started with no card.
    await expect
      .poll(async () => (await taskTitled(page, STANDING_REPRODUCE.title))?.status, {
        timeout: 90_000,
      })
      .toBe("active");
    const reader = await taskTitled(page, STANDING_ROUND.title);
    expect(reader).toBeDefined();
    // The plan waits as the reader card's one Build row.
    const title = m.cardBuildRowsTitle({ place: "GitHub" });
    await expect
      .poll(
        async () =>
          (await page.evaluate(() => window.infinitary.cards.list())).some(
            (one) => one.title === title,
          ),
        { timeout: 60_000 },
      )
      .toBe(true);
    await showCard(page, title);
    const rows = cardBody(page, title).locator("[data-inf-build-row]");
    await expect(rows).toHaveCount(1, { timeout: 45_000 });
    await expect(rows).toContainText(STANDING_PLAN.title);
    await expect(rows).not.toContainText(STANDING_REPRODUCE.title);
    expect(await taskTitled(page, STANDING_PLAN.title)).toBeUndefined();
    // The reader heard that the rule's standing answer filed its step.
    const heard = (app.mockProvider?.requestBodies() ?? []).some(
      (raw) =>
        raw.includes(STANDING_ROUND.goal) &&
        raw.includes("on the captain's standing answer for this automation"),
    );
    expect(heard).toBe(true);
    const evidence = process.env.INFINITARY_TASK_EVIDENCE_DIR;
    if (evidence) {
      await page.screenshot({ path: join(evidence, "standing-run-reader-card.png") });
      const board = await page.evaluate(() => window.infinitary.tasks.board());
      writeFileSync(
        join(evidence, "standing-run-board.txt"),
        board.tasks.map((one) => `${one.title}: ${one.status}`).join("\n"),
      );
    }
  } finally {
    await app.close();
    await github.close();
  }
});
