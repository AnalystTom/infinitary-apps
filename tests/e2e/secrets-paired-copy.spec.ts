import { expect, type Page, test } from "@playwright/test";
import { hostPlatform } from "../../src/core/platform";
import { SECRET_COPY_WORDS, SECRET_DEVICE_WORDS } from "../../src/shared/secrets";
import { resizeWindow } from "./layout";
import { regionShot } from "./pictures";
import { launchSecrets, type SecretsJourneyGlobal, secretsArea } from "./secretsHarness";
import { settingsSection } from "./settings";
import { shownCard } from "./stack";
import { MAC_ONLY_TAG } from "./tags";
import { focusOn, pressKey } from "./windowKeys";

const LABEL = "Staging deploy token";
const VALUE = "disposable-staging-deploy-token";
const MAC = "MacBook Air";

async function openSecrets(page: Page) {
  await pressKey(page.getByRole("button", { name: "Settings", exact: true }), "Enter");
  await pressKey(page.getByRole("tab", { name: "Secrets", exact: true }), "Enter");
  const section = settingsSection(page, "secrets");
  const row = section.locator("[data-secret-row]").filter({ hasText: LABEL });
  await expect(row).toBeVisible();
  return { section, row };
}

// INF-7970 part 3: only the enrolled window confirms and receives the value.
// Two isolated Electron apps exercise the authenticated link, real P-256 signing,
// protected storage and the Settings controls; only authentication and clipboard
// are stand-ins. The receiving writer, the home journal and the DOM are the oracles.
test("an enrolled Mac copies to its own clipboard and the first mate names it in history", {
  tag: MAC_ONLY_TAG,
}, async () => {
  const testInfo = test.info();
  test.skip(hostPlatform() !== "darwin", "a paired Mac is the approving window");
  test.setTimeout(120_000);
  const home = await launchSecrets({ env: { INFINITARY_DEVICE_NAME: "MacBook Pro" } });
  try {
    await home.app.evaluate(
      async (_electron, { label, value }) => {
        const { core } = (globalThis as SecretsJourneyGlobal).secretsJourney;
        await core.services.secrets.put({
          label,
          value,
          expectedVersion: 0,
          expectedRevision: null,
          environment: "staging",
        });
      },
      { label: LABEL, value: VALUE },
    );
    const invite = await home.page.evaluate(() =>
      window.infinitary.devices.invite({ kind: "mac" }),
    );
    const mac = await launchSecrets({ env: { INFINITARY_DEVICE_NAME: MAC } });
    try {
      await mac.page.evaluate((link) => {
        void window.infinitary.devices.join(link);
      }, invite.link);
      await expect(mac.page.locator("[data-remote-control]")).toHaveAttribute(
        "data-remote-control",
        "in-reach",
        { timeout: 30_000 },
      );
      await resizeWindow(mac.app, mac.page, { width: 1180, height: 780 });
      const { section, row } = await openSecrets(mac.page);
      await pressKey(row.locator("summary"), "Enter");
      const copy = row.getByRole("button", { name: SECRET_COPY_WORDS.copy, exact: true });
      await expect(copy).toHaveAttribute("aria-disabled", "true");
      const paired = (await home.page.evaluate(() => window.infinitary.devices.list())).find(
        ({ name }) => name === MAC,
      );
      if (!paired) throw new Error("The approving Mac did not pair");
      await home.page.evaluate(
        (id) => window.infinitary.secrets.action({ kind: "ask-phone", paired: id }),
        paired.id,
      );
      await pressKey(
        shownCard(home.page, SECRET_DEVICE_WORDS.enrollTitle(MAC)).getByRole("button", {
          name: SECRET_DEVICE_WORDS.confirm,
          exact: true,
        }),
        "Enter",
      );
      await expect(copy).not.toHaveAttribute("aria-disabled", "true");
      const homeConfirmationCount = await home.app.evaluate(() => {
        const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
        fixture.canConfirm = false;
        return fixture.confirmations;
      });
      await mac.app.evaluate(() => {
        (globalThis as SecretsJourneyGlobal).secretsJourney.confirmation = false;
      });
      await focusOn(copy);
      await pressKey(copy, "Enter");
      await expect(section.getByRole("status")).toHaveText(SECRET_COPY_WORDS.refused);
      expect(
        await mac.app.evaluate(
          () => (globalThis as SecretsJourneyGlobal).secretsJourney.clipboard.writes,
        ),
      ).toBe(0);
      expect((await home.page.evaluate(() => window.infinitary.secrets.view())).history).toEqual(
        [],
      );

      await mac.app.evaluate(() => {
        (globalThis as SecretsJourneyGlobal).secretsJourney.confirmation = true;
      });
      await pressKey(copy, "Enter");
      const clear = row.getByRole("button", { name: SECRET_COPY_WORDS.clearNow, exact: true });
      await expect(clear).toBeVisible();
      const receiving = await mac.app.evaluate((_electron, expected) => {
        const { clipboard, confirmations } = (globalThis as SecretsJourneyGlobal).secretsJourney;
        return { received: clipboard.held === expected, writes: clipboard.writes, confirmations };
      }, VALUE);
      expect(receiving).toEqual({ received: true, writes: 1, confirmations: 2 });
      expect(
        await home.app.evaluate(() => {
          const { clipboard, confirmations } = (globalThis as SecretsJourneyGlobal).secretsJourney;
          return { writes: clipboard.writes, confirmations };
        }),
      ).toEqual({ writes: 0, confirmations: homeConfirmationCount });
      expect(
        await mac.page.evaluate((value) => document.body.textContent?.includes(value), VALUE),
      ).toBe(false);
      await expect(row.locator("summary")).toContainText("Copy authorized on");
      await regionShot(row, testInfo.outputPath("copy-row-after.png"));

      await resizeWindow(home.app, home.page, { width: 1180, height: 780 });
      const { section: homeSection } = await openSecrets(home.page);
      await secretsArea(home.page, "history");
      const item = homeSection.locator("[data-secret-history-item]").filter({ hasText: LABEL });
      await expect(item).toHaveCount(1);
      await expect(item).toContainText("Authorized ·");
      await expect(item).toContainText(`Copy authorized on ${MAC}`);
      await expect(item).not.toContainText("Completed");
      await regionShot(item, testInfo.outputPath("copy-history-after.png"));

      await pressKey(clear, "Enter");
      await expect(copy).toBeFocused();
      await expect(clear).toHaveCount(0);
      expect(
        await mac.app.evaluate(() => {
          const { clipboard } = (globalThis as SecretsJourneyGlobal).secretsJourney;
          return { empty: clipboard.held === null, clears: clipboard.clears };
        }),
      ).toEqual({ empty: true, clears: 1 });

      // The Authorized review choice records consent even when the receiving writer refuses.
      await mac.app.evaluate(() => {
        (globalThis as SecretsJourneyGlobal).secretsJourney.clipboard.refuseWrite = true;
      });
      await pressKey(copy, "Enter");
      await expect(section.getByRole("status")).toHaveText(SECRET_COPY_WORDS.unavailable);
      await expect(clear).toHaveCount(0);
      expect(
        await mac.app.evaluate(() => {
          const { clipboard } = (globalThis as SecretsJourneyGlobal).secretsJourney;
          return { empty: clipboard.held === null, writes: clipboard.writes };
        }),
      ).toEqual({ empty: true, writes: 2 });
      await pressKey(homeSection.getByRole("button", { name: "Refresh", exact: true }), "Enter");
      await expect(item).toHaveCount(2);
      await expect(item.first()).toContainText(`Copy authorized on ${MAC}`);
      await expect(item.first()).not.toContainText("Completed");
    } finally {
      await mac.close();
    }
  } finally {
    await home.close();
  }
});
