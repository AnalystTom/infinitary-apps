import { expect, type Page, test } from "@playwright/test";
import {
  SAVED_DECISION_WORDS,
  SECRET_APPROVAL_CARD_WORDS,
  SECRET_DEVICE_WORDS,
  SECRETS_WORDS,
  secretsNamed,
} from "../../src/shared/secrets";
import type { LaunchedApp } from "./launch";
import { launchSecrets, type SecretsJourneyGlobal, secretsArea } from "./secretsHarness";
import { settingsSection } from "./settings";
import { shownCard } from "./stack";
import { focusOn, pressKey } from "./windowKeys";

const AIR = "MacBook Air";
const CALENDAR = "Planning calendar";

// INF-7970 part 2: an enrolled Mac's own confirmation removes saved authority even
// when the first mate cannot confirm, while a decline changes nothing. Two isolated
// apps use disposable custody and a stand-in system confirmation; enrollment, the
// P-256 signer, pairing and sealed authority persistence are real. The two windows'
// Settings rows and confirmation counts show where the decision was made.
test("the approving Mac confirms removal of a saved decision and an approval device", async () => {
  test.setTimeout(120_000);
  const pro = await launchSecrets({ env: { INFINITARY_DEVICE_NAME: "MacBook Pro" } });
  let air: LaunchedApp | undefined;
  try {
    const keep = await pro.app.evaluate(async (_electron, label) => {
      const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
      const secrets = fixture.core.services.secrets;
      await secrets.put({
        label,
        ref: "planning-calendar",
        value: "isolated-planning-token",
        expectedVersion: 0,
        expectedRevision: null,
        environment: "",
      });
      secrets.registerBroker(
        fixture.httpBroker({
          id: "planning-calendar",
          label,
          resolve: () => ({
            url: "https://www.googleapis.com/calendar/v3/calendars/primary/events",
            method: "POST",
            read: false,
            credentials: {
              access: {
                ref: "planning-calendar",
                delivery: { kind: "header", name: "authorization", prefix: "Bearer " },
              },
            },
            operation: "Add a planning meeting",
            result: "Calendar response to the trusted owner only",
          }),
          send: async () => new Response(JSON.stringify({ id: "planning-meeting" })),
        }),
      );
      return secrets.broker(
        {
          id: "planning-meeting",
          reason: "Add the reviewed meeting",
          broker: "planning-calendar",
          input: { calendar: "primary" },
        },
        "",
      );
    }, CALENDAR);
    expect(keep.state).toBe("waiting");
    const title = SECRET_APPROVAL_CARD_WORDS.title(secretsNamed([CALENDAR]), null);
    await pressKey(
      shownCard(pro.page, title).getByRole("button", { name: SECRETS_WORDS.always, exact: true }),
      "Enter",
    );
    const homeView = () => pro.page.evaluate(() => window.infinitary.secrets.view());
    await expect.poll(async () => (await homeView()).rules.length).toBe(1);

    const invite = await pro.page.evaluate(() => window.infinitary.devices.invite({ kind: "mac" }));
    air = await launchSecrets({ env: { INFINITARY_DEVICE_NAME: AIR } });
    const page = air.page;
    await page.evaluate((link) => {
      void window.infinitary.devices.join(link);
    }, invite.link);
    await expect(page.locator("[data-remote-control]")).toHaveAttribute(
      "data-remote-control",
      "in-reach",
      { timeout: 30_000 },
    );
    const paired = (await pro.page.evaluate(() => window.infinitary.devices.list())).find(
      ({ name }) => name === AIR,
    );
    if (!paired) throw new Error("The home did not list the linked window");

    await openSecrets(page);
    const section = settingsSection(page, "secrets");
    await secretsArea(page, "decisions");
    const remove = section.getByRole("button", { name: SECRETS_WORDS.remove, exact: true });
    await expect(remove).toBeDisabled();

    await pro.page.evaluate(
      (id) => window.infinitary.secrets.action({ kind: "ask-phone", paired: id }),
      paired.id,
    );
    const enroll = shownCard(pro.page, SECRET_DEVICE_WORDS.enrollTitle(AIR));
    await pressKey(
      enroll.getByRole("button", { name: SECRET_DEVICE_WORDS.confirm, exact: true }),
      "Enter",
    );
    await expect
      .poll(async () => (await homeView()).devices.map(({ label }) => label))
      .toEqual([AIR]);
    const localBefore = await pro.app.evaluate(() => {
      const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
      fixture.canConfirm = false;
      return fixture.confirmations;
    });
    const localConfirmations = () =>
      pro.app.evaluate(() => (globalThis as SecretsJourneyGlobal).secretsJourney.confirmations);
    const approvingApp = air.app;
    const remoteConfirmations = () =>
      approvingApp.evaluate(
        () => (globalThis as SecretsJourneyGlobal).secretsJourney.confirmations,
      );
    await expect(remove).toBeEnabled();
    await air.app.evaluate(() => {
      (globalThis as SecretsJourneyGlobal).secretsJourney.confirmation = false;
    });

    const question = section.getByRole("button", {
      name: SAVED_DECISION_WORDS.removeConfirm,
      exact: true,
    });
    await focusOn(remove);
    await pressKey(remove, "Enter");
    await expect(
      section.getByRole("button", { name: SAVED_DECISION_WORDS.keep, exact: true }),
    ).toBeFocused();
    expect((await homeView()).question).toBeNull();
    await pressKey(question, "Enter");
    await expect(section.getByRole("status")).toHaveText(SAVED_DECISION_WORDS.unchanged);
    expect((await homeView()).rules).toHaveLength(1);
    expect(await remoteConfirmations()).toBe(1);

    await air.app.evaluate(() => {
      (globalThis as SecretsJourneyGlobal).secretsJourney.confirmation = true;
    });
    await pressKey(remove, "Enter");
    await pressKey(question, "Enter");
    await expect(section.getByText(SECRETS_WORDS.noDecisions, { exact: true })).toBeVisible();
    expect((await homeView()).rules).toEqual([]);
    expect(await remoteConfirmations()).toBe(2);

    await secretsArea(page, "phone");
    const devices = section.getByRole("region", { name: SECRETS_WORDS.devicesRegion });
    const stop = devices.getByRole("button", { name: SECRETS_WORDS.stopApprovals, exact: true });
    await expect(stop).toBeEnabled();
    await pressKey(stop, "Enter");
    await expect(
      devices.getByRole("button", { name: SECRET_DEVICE_WORDS.keep, exact: true }),
    ).toBeFocused();
    await pressKey(stop, "Enter");
    await expect(devices.getByText(SECRETS_WORDS.noDevices, { exact: true })).toBeVisible();
    expect((await homeView()).devices).toEqual([]);
    expect(await remoteConfirmations()).toBe(3);
    expect(await localConfirmations()).toBe(localBefore);
  } finally {
    await air?.close();
    await pro.close();
  }
});

async function openSecrets(page: Page) {
  await pressKey(page.getByRole("button", { name: "Settings", exact: true }), "Enter");
  await pressKey(
    page.getByRole("tablist").first().getByRole("tab", { name: "Secrets", exact: true }),
    "Enter",
  );
}
