import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { ACTIONS } from "../../src/shared/actions";
import * as m from "../../src/shared/i18n/messages.generated";
import {
  SECRET_APPROVAL_CARD_WORDS,
  SECRET_QUESTION_WORDS,
  SECRETS_RECOVERY_WORDS,
  SECRETS_WORDS,
  type SecretAction,
  type SecretsView,
  secretsNamed,
} from "../../src/shared/secrets";
import { scratchDir } from "../helpers/scratchDirs";
import { cardBody } from "./frames";
import type { LaunchedApp } from "./launch";
import { feedLine } from "./rails";
import { launchSecrets, type SecretsJourneyGlobal, secretsArea } from "./secretsHarness";
import { settingsSection } from "./settings";
import { shownCard } from "./stack";
import { focusOn, pressKey, runFromSearch } from "./windowKeys";

/**
 * INF-7970's approved plan, part 1 (docs/secrets.md, "From a window on another
 * computer"), the uses half: a window on another computer follows Secrets
 * changed elsewhere as they happen; reviews and cancels a waiting request; ends
 * a temporary read with one feed line; exports Use history to its own computer
 * and deletes it behind a question only that window shows; keeps every
 * control only the first mate's window has off, refused when sent anyway; and
 * a value typed there reaches no diagnostics or saved file of either app.
 * Data: the first mate on `launchSecrets`' disposable custody, an invented
 * calendar credential whose broker records delivery instead of reaching
 * Google, and a second app joined to it as a window, both on this computer
 * with their own data.
 * Completion signal: the window's rows, waiting line, status lines and the
 * file its export saved; the home's feed lines, uses and Secrets view; and
 * each app's own files.
 * Prerequisites: Electron and the built renderer; no account, native store or
 * network. Shared resources: none beyond the loopback link between the two.
 */

const CALENDAR = "Planning calendar";
const ADDED_AT_HOME = "Release signing key";
const TYPED_HERE = "Sentry DSN";
const TOKEN = "ya29.invented-calendar-window-proof";
const TYPED_VALUE = "https://invented-window-typed@example.invalid/7";
const AIR = "MacBook Air";
const PRO = "MacBook Pro";

test("a window on another computer follows Secrets, reviews, cancels and ends uses, and handles Use history there", async () => {
  test.setTimeout(240_000);
  const pro = await launchSecrets({ env: { INFINITARY_DEVICE_NAME: PRO } });
  let air: LaunchedApp | undefined;
  try {
    await pro.app.evaluate(
      async (_electron, { label, token }) => {
        const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
        fixture.readProbe = { deliveries: 0, credentialMatched: true };
        fixture.core.services.secrets.registerBroker(
          fixture.httpBroker({
            id: "calendar-window-proof",
            label,
            resolve: () => ({
              url: "https://www.googleapis.com/calendar/v3/calendars/primary/events",
              method: "GET",
              credentials: {
                access: {
                  ref: "planning-calendar",
                  delivery: { kind: "header", name: "authorization", prefix: "Bearer " },
                },
              },
              operation: "Read planning meetings",
              read: true,
              result: "Calendar response to the trusted owner only",
            }),
            send: async (_url, options) => {
              const probe = fixture.readProbe;
              if (!probe) throw new Error("No calendar proof was prepared.");
              probe.deliveries += 1;
              probe.credentialMatched &&=
                new Headers(options?.headers).get("authorization") === `Bearer ${token}`;
              return new Response(JSON.stringify({ items: [] }));
            },
          }),
        );
        await fixture.core.services.secrets.put({
          ref: "planning-calendar",
          label,
          value: token,
          expectedVersion: 0,
          expectedRevision: null,
          environment: "",
        });
      },
      { label: CALENDAR, token: TOKEN },
    );
    const request = (id: string) =>
      pro.app.evaluate(
        async (_electron, id) =>
          (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets.broker(
            {
              id,
              reason: "Read the next planning meeting",
              broker: "calendar-window-proof",
              input: { calendar: "primary" },
            },
            "",
          ),
        id,
      );
    const homeView = () =>
      pro.app.evaluate(
        () =>
          (
            globalThis as SecretsJourneyGlobal
          ).secretsJourney.core.services.secrets.view() as Promise<SecretsView>,
      );
    const invite = await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }));
    // The same build as the first mate's, so no Update the app card takes either window's stage.
    air = await launchSecrets({ env: { INFINITARY_DEVICE_NAME: AIR } });
    const { page } = air;
    // Joining starts the window over as the other Mac's, so the call is not awaited in it.
    await page.evaluate((link) => {
      void window.infinitary.devices.join(link);
    }, invite.link);
    // Joining starts the window over, which takes longer than one look.
    await expect(page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
      { timeout: 30_000 },
    );
    const section = settingsSection(page, "secrets");
    const rowOf = (label: string) => section.locator("li[data-secret-row]", { hasText: label });
    const waiting = section.locator("[data-secret-waiting]");
    const title = SECRET_APPROVAL_CARD_WORDS.title(secretsNamed([CALENDAR]), null);

    await test.step("a secret added on the first mate's computer shows in the open window without a reload", async () => {
      await openSecrets(page);
      await expect(rowOf(CALENDAR)).toBeVisible();
      await expect(rowOf(ADDED_AT_HOME)).toHaveCount(0);
      await pro.app.evaluate(async (_electron, label) => {
        await (globalThis as SecretsJourneyGlobal).secretsJourney.core.services.secrets.put({
          label,
          value: "invented-release-signing-value",
          expectedVersion: 0,
          expectedRevision: null,
          environment: "",
        });
      }, ADDED_AT_HOME);
      await expect(rowOf(ADDED_AT_HOME)).toBeVisible();
    });

    await test.step("a value typed in the window is kept on the first mate's computer", async () => {
      const add = section.getByRole("button", { name: SECRETS_WORDS.add, exact: true });
      await focusOn(add);
      await pressKey(add, "Enter");
      const name = section.getByLabel(SECRETS_WORDS.name, { exact: true });
      await expect(name).toBeFocused();
      await name.fill(TYPED_HERE);
      await section.getByLabel(SECRETS_WORDS.value, { exact: true }).fill(TYPED_VALUE);
      await pressKey(
        section.getByRole("button", { name: SECRETS_WORDS.save, exact: true }),
        "Enter",
      );
      await expect(rowOf(TYPED_HERE)).toBeVisible();
      expect((await homeView()).entries.map((entry) => entry.label)).toContain(TYPED_HERE);
    });

    await test.step("Review request brings the waiting card forward in the window, and Cancel request cancels the use with one feed line", async () => {
      const asked = await request("window-cancelled-read");
      expect(asked.state).toBe("waiting");
      await expect(waiting).toContainText(CALENDAR);
      await pressKey(
        waiting.getByRole("button", { name: SECRETS_WORDS.waiting, exact: true }),
        "Enter",
      );
      await expect(page.locator("[data-settings-column]")).toHaveCount(0);
      await expect(shownCard(page, title)).toBeVisible();
      // The first mate's own window stays where it was: the review was the other window's.
      await expect(pro.page.locator("[data-settings-column]")).toHaveCount(0);

      await openSecrets(page);
      await pressKey(
        waiting.getByRole("button", { name: m.settingsSecretsCancelRequest(), exact: true }),
        "Enter",
      );
      await expect(waiting).toHaveCount(0);
      expect((await homeView()).uses.find((use) => use.request === asked.request)?.state).toBe(
        "cancelled",
      );
      await expect(
        feedLine(pro.page, m.secretsWindowCancelled({ computer: AIR, secret: CALENDAR })),
      ).toHaveCount(1);
      expect(
        await pro.app.evaluate(
          () => (globalThis as SecretsJourneyGlobal).secretsJourney.readProbe?.deliveries,
        ),
      ).toBe(0);
    });

    await test.step("End access on a temporary read ends it from the window with one feed line", async () => {
      const asked = await request("window-allowed-read");
      expect(asked.state).toBe("waiting");
      // Approving a use stays a decision on the card; here the first mate's window gives it.
      await expect(cardBody(pro.page, title).locator("body")).toBeVisible();
      await runFromSearch(pro.app, pro.page, "focus.card-actions");
      await pressKey(
        shownCard(pro.page, title).getByRole("button", { name: SECRETS_WORDS.short, exact: true }),
        "Enter",
      );
      await expect
        .poll(
          async () => (await homeView()).uses.find((use) => use.request === asked.request)?.state,
        )
        .toBe("completed");
      const end = rowOf(CALENDAR).getByRole("button", { name: SECRETS_WORDS.end, exact: true });
      await expect(end).toBeVisible();
      await pressKey(end, "Enter");
      await expect(end).toHaveCount(0);
      expect((await homeView()).reads).toEqual([]);
      await expect(
        feedLine(pro.page, m.secretsWindowEnded({ computer: AIR, secret: CALENDAR })),
      ).toHaveCount(1);
      // The Settings act's own Activity line would be a second one.
      await expect(
        feedLine(pro.page, ACTIONS["secret-end-read"].done({ label: CALENDAR })),
      ).toHaveCount(0);
      expect((await request("window-after-end")).state).toBe("waiting");
      // History is deleted only once no use waits.
      await pressKey(
        waiting.getByRole("button", { name: m.settingsSecretsCancelRequest(), exact: true }),
        "Enter",
      );
      await expect(waiting).toHaveCount(0);
    });

    await test.step("Export history saves on the window's own computer, and Delete history asks only there", async () => {
      const saved = join(scratchDir("secrets-window-export-"), "secrets-history.json");
      await air?.app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = (async () => ({ canceled: false, filePath })) as never;
      }, saved);
      await secretsArea(page, "history");
      const history = section.getByRole("region", { name: SECRETS_WORDS.historyRegion });
      // The history is the first mate's computer's to keep, and the line says so.
      await expect(history).toContainText(`kept on ${PRO}`);
      await pressKey(
        history.getByRole("button", { name: m.settingsSecretsExportHistory(), exact: true }),
        "Enter",
      );
      await expect(history.getByRole("status")).toHaveText(m.settingsSecretsHistoryExported());
      const exported = readFileSync(saved, "utf8");
      expect(exported).toContain("window-allowed-read");
      expect(exported).not.toContain(TOKEN);

      const remove = history.getByRole("button", {
        name: m.settingsSecretsDeleteHistory(),
        exact: true,
      });
      await focusOn(remove);
      await pressKey(remove, "Enter");
      await expect(history).toContainText(SECRET_QUESTION_WORDS.historyTitle);
      await expect(
        history.getByRole("button", { name: SECRET_QUESTION_WORDS.keepHistory, exact: true }),
      ).toBeFocused();
      // The question is this window's: the first mate's own window has none open.
      expect((await homeView()).question).toBeNull();
      const confirm = history.getByRole("button", {
        name: SECRET_QUESTION_WORDS.deleteHistory,
        exact: true,
      });
      await focusOn(confirm);
      await pressKey(confirm, "Enter");
      await expect(section).toContainText(SECRET_QUESTION_WORDS.historyDeleted);
      await expect(feedLine(pro.page, m.secretsWindowHistory({ computer: AIR }))).toHaveCount(1);
      expect(
        (await homeView()).history.some((item) => item.request === "window-allowed-read"),
      ).toBe(false);
    });

    await test.step("each control only the first mate's window has is off in the window and refused when sent", async () => {
      await secretsArea(page, "copy");
      const there = m.settingsSecretsOnlyThere({ mac: PRO });
      const recovery = section.getByRole("region", { name: SECRETS_RECOVERY_WORDS.region });
      for (const name of [
        SECRETS_RECOVERY_WORDS.saveButton,
        SECRETS_RECOVERY_WORDS.restoreButton,
      ]) {
        const button = recovery.getByRole("button", { name, exact: true });
        await expect(button).toHaveAttribute("aria-disabled", "true");
        await expect(button).toHaveAttribute("aria-description", there);
      }
      const entry = (await homeView()).entries.find((one) => one.label === CALENDAR);
      if (!entry) throw new Error("no row");
      const refused: SecretAction[] = [
        { kind: "unlock" },
        { kind: "copy", ref: entry.ref, version: entry.version, revision: entry.revision },
        { kind: "clear-copy" },
        { kind: "backup-recovery" },
        { kind: "restore-recovery" },
        { kind: "start-over" },
        { kind: "save-rules", rules: [] },
        { kind: "forget-device", device: "a-phone" },
        { kind: "ask-phone", paired: "a-phone" },
        { kind: "cancel-phone", paired: "a-phone" },
      ];
      for (const action of refused)
        expect(
          (await page.evaluate((input) => window.infinitary.secrets.action(input), action)).message,
          action.kind,
        ).toBe(there);
      const fixture = await pro.app.evaluate(() => {
        const { clipboard, confirmations } = (globalThis as SecretsJourneyGlobal).secretsJourney;
        return { clipboard, confirmations };
      });
      // The one confirmation is the read the first mate's window allowed above.
      expect(fixture).toEqual({
        clipboard: { held: null, writes: 0, clears: 0 },
        confirmations: 1,
      });
    });

    await test.step("a value typed in the window reaches no diagnostics or saved file of either app", async () => {
      const launched = air;
      if (!launched) throw new Error("no window");
      await launched.close();
      air = undefined;
      for (const dir of [launched.userDataDir, launched.diagnosticsDir, pro.diagnosticsDir])
        for (const file of filesUnder(dir))
          expect(readFileSync(file).includes(TYPED_VALUE), file).toBe(false);
    });
  } finally {
    await air?.close();
    await pro.close();
  }
});

async function openSecrets(page: Page): Promise<void> {
  await pressKey(page.getByRole("button", { name: "Settings", exact: true }), "Enter");
  const tab = page.getByRole("tablist").first().getByRole("tab", { name: "Secrets", exact: true });
  await pressKey(tab, "Enter");
  await expect(
    settingsSection(page, "secrets").locator("li[data-secret-row]").first(),
  ).toBeVisible();
}

/** Every file under a folder, at any depth. */
function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((name) => join(dir, name))
    .filter((path) => statSync(path, { throwIfNoEntry: false })?.isFile());
}
