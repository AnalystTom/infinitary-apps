import { execFile } from "node:child_process";
import { realpathSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { decode } from "@toon-format/toon";
import { hostEnv } from "../../src/core/hostEnv";
import { SECRET_ASK_WORDS, SECRETS_CHECK_WORDS } from "../../src/core/secrets/commandWords";
import { SECRETS_COMMAND } from "../../src/core/secrets/requests";
import * as m from "../../src/shared/i18n/messages.generated";
import { SECRETS_CREW_OFF_WORDS, SECRETS_WORDS } from "../../src/shared/secrets";
import { scratchDir } from "../helpers/scratchDirs";
import { launchSecrets, type SecretsJourneyGlobal } from "./secretsHarness";
import { settingsSection } from "./settings";
import { runFromSearch } from "./windowKeys";

const TASK = { id: "secrets-cannot-confirm-task", title: "Check the staging deployment" };
const SECRET = { ref: "staging-deploy", label: "Staging deployment" };
const TOKEN = "invented-cannot-confirm-token";

// Intent: INF-7715's plan, the captain's pick "Keep it for your sign-ins; turn
// off the crew's part and say why": on a computer that cannot confirm the
// person and has no approving phone or Mac, Settings -> Secrets leads with the
// notice and keeps Add secret and Move from another tool off, and the crew's
// check, inject and ask answer at once with the reason instead of a card.
// Data: an invented secret kept through the real controller, the real app,
// renderer, IPC and task command, over `launchSecrets`' disposable custody,
// with its confirmation stand-in saying the system cannot confirm anyone.
// Completion: the notice and the off buttons show, the check answers
// confirmation, inject and ask answer unavailable, and no card goes up.
// Prerequisites: Electron and the built renderer; no account, native store or
// network. Shared resources: none beyond its own scratch folders.
test("a computer that cannot confirm the person turns off the crew's part of Secrets and says so", async () => {
  const cwd = realpathSync(scratchDir("secrets-cannot-confirm-"));
  writeFileSync(join(cwd, "check.sh"), "exit 0\n");
  const launched = await launchSecrets();
  const { app, page } = launched;
  try {
    const shell = await app.evaluate(
      async (_electron, { task, secret, token }) => {
        const fixture = (globalThis as SecretsJourneyGlobal).secretsJourney;
        const services = fixture.core.services;
        await services.secrets.put({
          ...secret,
          value: token,
          expectedVersion: 0,
          expectedRevision: null,
          environment: "",
        });
        fixture.canConfirm = false;
        if (!services.taskCommands) throw new Error("No task channel in the isolated app.");
        services.tasks.create({ ...task, prompt: task.title, repoId: null });
        return services.taskCommands.grant("secrets-cannot-confirm", {
          secrets: services.secrets.commandFor({ task: task.id }),
        });
      },
      { task: TASK, secret: SECRET, token: TOKEN },
    );

    await runFromSearch(app, page, "settings.secrets");
    const section = settingsSection(page, "secrets");
    const notice = section.locator("[data-secrets-crew-off]");
    await expect(notice).toContainText(SECRETS_CREW_OFF_WORDS.title);
    await expect(notice).toContainText(SECRETS_CREW_OFF_WORDS.body);
    await expect(section.getByText(SECRETS_CREW_OFF_WORDS.custody)).toBeVisible();
    for (const name of [SECRETS_WORDS.add, m.settingsSecretsMove()]) {
      const button = section.getByRole("button", { name, exact: true });
      await expect(button).toHaveAttribute("aria-disabled", "true");
      await expect(button).toHaveAttribute("aria-description", SECRETS_CREW_OFF_WORDS.note);
    }

    const [bin] = shell.path;
    if (!bin) throw new Error("The task channel supplied no command folder.");
    const axi = async (args: string[]) => {
      const result = await promisify(execFile)(join(bin, SECRETS_COMMAND), args, {
        cwd,
        env: { ...hostEnv(), ...shell.env, PATH: [...shell.path, hostEnv().PATH].join(delimiter) },
        encoding: "utf8",
      });
      expect(result.stdout).not.toContain(TOKEN);
      return decode(result.stdout);
    };
    const mapping = JSON.stringify({ SERVICE_TOKEN: SECRET.ref });
    expect(await axi(["check", "--env", mapping, "--", "/bin/sh", "check.sh"])).toEqual({
      check: { problem: "confirmation" },
      help: SECRETS_CHECK_WORDS.problem.confirmation,
    });
    expect(
      await axi([
        "inject",
        "--env",
        mapping,
        "--reason",
        "Check the staging deployment",
        "--id",
        "staging-proof",
        "--",
        "/bin/sh",
        "check.sh",
      ]),
    ).toMatchObject({
      receipt: { state: "unavailable" },
      help: SECRETS_CHECK_WORDS.cannotConfirm,
    });
    expect(
      await axi([
        "ask",
        "--secrets",
        JSON.stringify([{ name: "Stripe test key" }]),
        "--reason",
        "Charge the test card",
        "--id",
        "stripe-key",
      ]),
    ).toMatchObject({ help: SECRET_ASK_WORDS.cannotConfirm });
    // Every answer came before any card: none waits for the captain.
    expect(
      await app.evaluate(async () =>
        (
          await (globalThis as SecretsJourneyGlobal).secretsJourney.core.dispatch(
            "inf:cards:list",
            [],
          )
        ).map((card) => card.title),
      ),
    ).toEqual([]);
  } finally {
    await launched.close();
  }
});
