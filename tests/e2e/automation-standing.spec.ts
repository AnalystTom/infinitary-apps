import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { Scheduler } from "../../src/core/orchestrator/scheduler";
import { openDatabase } from "../../src/core/storage/db";
import { ScheduleStore } from "../../src/core/storage/scheduleStore";
import { TaskStore } from "../../src/core/storage/taskRecords";
import type { AutomationStandingStarts } from "../../src/shared/automation";
import * as m from "../../src/shared/i18n/messages.generated";
import { WRITE_ASK_CAP } from "../../src/shared/writeAsk";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import { STUB_OPEN_ISSUE, seedGitHubSignIn, startGitHubStub } from "./githubStub";
import { askFirstmate } from "./lastTurn";
import { type LaunchedApp, launchApp } from "./launch";
import { APP_CATALOG_PROMPT_MARKER, type Scenario } from "./mockProvider";
import { seedProject } from "./projectSeed";
import { readSavedData } from "./savedData";
import {
  PAIR_ROUND,
  pairPlan,
  pairRoundFirstmate,
  pairRoundReader,
  STANDING_PLAN,
  STANDING_REPRODUCE,
  STANDING_ROUND,
  standingRoundFirstmate,
  standingRoundReader,
} from "./scenarios/standingStarts";
import { settingsSection } from "./settings";
import { showCard } from "./stack";
import { pressKey, typeToOption } from "./windowKeys";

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
 *   approval card. A run whose two readers propose ten plans the rule files
 *   for later files eight between them, and the other two ask.
 * - Completion signal: the rule as the app reads it, and the Setup's
 *   selects; the board's tasks, the approval card's rows and kept asks, and
 *   what the reader and the first mate heard.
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
    await typeToOption(reproduce, "start");
    await expect(reproduce).toHaveValue("start");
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

/**
 * Meterlab on GitHub over a bare repository here, and a daily rule on it
 * with these standing answers, missed while the app was closed so the
 * start's one catch-up runs it; launched with the round's scripts.
 */
async function launchRound(
  prefix: string,
  prompt: string,
  standingStarts: AutomationStandingStarts,
  scenarios: Scenario[],
) {
  const userDataDir = scratchDir(prefix);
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
    prompt,
    true,
    INTAKE,
    "repo-meterlab",
    { standingStarts },
  );
  store.setNextFire(rule.id, Date.now() - 60_000);
  db.close();
  seedGitHubSignIn(userDataDir);
  const github = await startGitHubStub();
  github.setProjects([
    { fullName: "octo/meterlab", private: true, updatedAt: "2026-09-22T10:00:00Z" },
  ]);
  const app = await launchApp({ withMockProvider: true, scenarios, userDataDir, env: github.env });
  return { app, github };
}

/** What the first mate heard when a standing answer filed a reader's Build row (`build-row-filed`). */
const filedOnStanding = (app: LaunchedApp, readerKey: string) =>
  (app.mockProvider?.requestBodies() ?? []).filter((raw) =>
    raw.includes(
      `the captain's standing answer for ${readerKey}'s automation filed its Build row, with no card,`,
    ),
  );

test("a rule's run files its reader's reproduce step with no card on Start it, and its plan still asks on the reader's card", async () => {
  test.setTimeout(4 * 60_000);
  const { app, github } = await launchRound(
    "infinitary-automation-standing-run-",
    STANDING_ROUND.prompt,
    { reproduce: "start" },
    [standingRoundFirstmate, standingRoundReader],
  );
  try {
    const { page } = app;
    // The reproduce step is filed and started with no card.
    await expect
      .poll(async () => (await taskTitled(page, STANDING_REPRODUCE.title))?.status, {
        timeout: 90_000,
      })
      .toBe("active");
    const reader = await taskTitled(page, STANDING_ROUND.title);
    const step = await taskTitled(page, STANDING_REPRODUCE.title);
    expect(reader).toBeDefined();
    // The first mate heard the filing from the host, to start now.
    await expect
      .poll(
        () =>
          filedOnStanding(app, reader?.key ?? "").some((raw) =>
            raw.includes(`as ${step?.key}, to start now: work on issue #${STUB_OPEN_ISSUE}`),
          ),
        { timeout: 45_000 },
      )
      .toBe(true);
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

test("a round's two readers file a card's worth of plans on the rule's standing answer between them, and the rest ask on their cards", async () => {
  test.setTimeout(5 * 60_000);
  const { app, github } = await launchRound(
    "infinitary-automation-standing-pair-",
    PAIR_ROUND.prompt,
    { plan: "later" },
    [pairRoundFirstmate, pairRoundReader],
  );
  try {
    const { page } = app;
    const offered: string[] = PAIR_ROUND.readers.flatMap((_, reader) =>
      Array.from({ length: PAIR_ROUND.plansEach }, (_, n) => pairPlan(reader, n + 1).title),
    );
    const board = async () => (await page.evaluate(() => window.infinitary.tasks.board())).tasks;
    const title = m.cardBuildRowsTitle({ place: "GitHub" });
    const readers = async () =>
      (await board()).filter((task) =>
        PAIR_ROUND.readers.some((reader) => reader.title === task.title),
      );
    // The two offers past the card's worth wait as Build rows for the captain.
    const kept = async () => {
      const ids = (await readers()).map((reader) => reader.id);
      return readSavedData(app.userDataDir, (db) =>
        ids.flatMap((id) =>
          (new TaskStore(db).get(id)?.delivery?.writeAsks ?? []).filter(
            (ask) => ask.kind === "build" && ask.outcome === undefined,
          ),
        ),
      );
    };
    // Every offer of both readers is answered once the filed and the kept make ten.
    await expect
      .poll(
        async () =>
          (await board()).filter((task) => offered.includes(task.title)).length +
          (await kept()).length,
        { timeout: 150_000 },
      )
      .toBe(offered.length);
    const filed = (await board()).filter((task) => offered.includes(task.title));
    expect(filed).toHaveLength(WRITE_ASK_CAP);
    expect(filed.every((task) => task.status !== "active")).toBe(true);
    expect(await kept()).toHaveLength(offered.length - WRITE_ASK_CAP);
    expect(
      (await page.evaluate(() => window.infinitary.cards.list())).some(
        (one) => one.title === title,
      ),
    ).toBe(true);
    // The first mate hears each filing from the host, kept for later.
    const pair = await readers();
    const heard = () =>
      [
        ...new Set(
          pair.flatMap((reader) =>
            filedOnStanding(app, reader.key).flatMap((raw) =>
              [
                ...raw.matchAll(
                  /automation filed its Build row, with no card, as (\S+), kept for later/g,
                ),
              ].map((match) => match[1]),
            ),
          ),
        ),
      ].sort();
    await expect.poll(heard, { timeout: 45_000 }).toEqual(filed.map((task) => task.key).sort());
  } finally {
    await app.close();
    await github.close();
  }
});
