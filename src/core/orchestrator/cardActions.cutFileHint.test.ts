/**
 * INF-7549's approved plan: the captain asked that when a file is cut, the
 * copy the first mate sees hints that "it needs to pass to a crewmate if full
 * read is needed". The first mate reads a cut file on three paths - the main
 * message box, a reply on its own card and the files a choice on its own card
 * carries - and each gets the hint under the pointer. A crewmate, which can
 * open the file, gets none. On a crewmate's card the files go where the
 * choice goes: a choice the app carries out tells the first mate. Each case
 * drives the real composer or a real CrewSupervisor through the crew harness.
 */
import type { Card } from "@shared/cards";
import { withAnythingElse } from "@shared/cards";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { initAttachmentsDir } from "../attachments";
import { prepareComposerTurn } from "../composerTurn";
import { CUT_FILE_FIRSTMATE_HINT, initOverflowDir } from "../overflow";
import { EMIT_CARD_TOOL } from "../pi/cardTool";
import { bindTool } from "../session/tools";
import type { CrewmateSpec } from "./crewSession";

fakeCrewTimersEachTest();

/** A build log of about 4,700 characters, past the 2,000 a reader gets inline. */
const LOG = Array.from(
  { length: 60 },
  (_, i) =>
    `2026-11-29 12:${String(i).padStart(2, "0")}:07 vite: transformed module src/renderer/page${i}.tsx in ${40 + i} ms`,
).join("\n");

/** The pointer line and the hint after it, as one reader receives them. */
const POINTER_THEN_HINT = new RegExp(
  `\\[truncated \\d+ more characters; full text: \\S+\\.txt\\]\\n${CUT_FILE_FIRSTMATE_HINT.replace(/[[\].?]/g, "\\$&")}`,
);

function prepared() {
  initAttachmentsDir(scratchDir("cut-hint-attachments-"));
  initOverflowDir(scratchDir("cut-hint-overflow-"));
}

function firstmateCard(h: ReturnType<typeof setup>): string {
  const id = h.supervisor.cards.addFirstmateCard({
    id: "fm-build",
    title: "Why did the build slow down",
    body: "<p>Paste the build log and I will look.</p>",
    actions: [
      { id: "look", label: "Look into it", default: true },
      { id: "skip", label: "Skip it" },
    ],
  });
  h.supervisor.cards.closeOut({ kind: "firstmate" }, "turn-end");
  return id;
}

type Action = { id: string; label: string; default?: boolean; effect?: unknown };

const LOOK_OR_SKIP: Action[] = [
  { id: "look", label: "Look into it", default: true },
  { id: "skip", label: "Skip it" },
];

async function crewmateCard(actions: Action[] = LOOK_OR_SKIP) {
  prepared();
  const crewmate = fakeCrewmate();
  const h = setup(crewmate);
  const { taskId } = await h.supervisor.intake.commission({
    title: "Speed up the build",
    intent: intentOf("speed up the build"),
  });
  await tick();
  const emitCard = bindTool(EMIT_CARD_TOOL, h.specs.at(-1) as CrewmateSpec);
  await emitCard.run({
    title: "Which module should I look at first",
    body: "<p>Paste the build log and I will pick.</p>",
    actions,
  });
  crewmate.emit({ type: "turn_end", taskId });
  crewmate.finishPrompt();
  await tick();
  const card = h.cardStore.listOpen().find((entry) => entry.taskId === taskId) as Card;
  return { ...h, crewmate, card };
}

function lastHeard(crewmate: ReturnType<typeof fakeCrewmate>): string {
  return crewmate.steer.mock.calls.at(-1)?.[0] ?? crewmate.promptCalls.at(-1) ?? "";
}

describe("a cut file's hint goes to the first mate only", () => {
  it("follows the pointer in a message from the main box", () => {
    prepared();
    const turn = prepareComposerTurn({
      text: "Why is the build slow?",
      files: [{ name: "build.log", text: LOG }],
    });
    expect(turn.text).toMatch(POINTER_THEN_HINT);
  });

  it("follows the pointer in a reply on a first mate card", () => {
    prepared();
    const h = setup(fakeCrewmate());
    const id = firstmateCard(h);
    const converse = vi.fn();
    h.supervisor.setFirstmateHooks({
      notifyOp: vi.fn(),
      retryConverse: vi.fn(),
      converseAboutCard: converse,
    });
    h.supervisor.cardActions.replyToCard(id, "Here it is", undefined, undefined, undefined, [
      { name: "build.log", text: LOG },
    ]);
    expect(converse).toHaveBeenCalledTimes(1);
    expect(converse.mock.calls[0]?.[1]).toMatch(POINTER_THEN_HINT);
  });

  it("follows the pointer in the files a choice on a first mate card carries", () => {
    prepared();
    const h = setup(fakeCrewmate());
    const id = firstmateCard(h);
    const before = h.ops.length;
    h.supervisor.cardActions.act(id, "look", "chrome", {
      answers: withAnythingElse([], "Here it is"),
      files: [{ name: "build.log", text: LOG }],
    });
    const told = h.ops.slice(before);
    expect(told).toHaveLength(1);
    expect(told[0]).toMatch(POINTER_THEN_HINT);
  });

  it("is not in a reply a crewmate hears", async () => {
    const h = await crewmateCard();
    h.supervisor.cardActions.replyToCard(h.card.id, "Here it is", undefined, undefined, undefined, [
      { name: "build.log", text: LOG },
    ]);
    await tick();
    const heard = lastHeard(h.crewmate);
    expect(heard).toContain("[truncated ");
    expect(heard).not.toContain(CUT_FILE_FIRSTMATE_HINT);
  });

  it("is not in a choice's files a crewmate hears", async () => {
    const h = await crewmateCard();
    h.supervisor.cardActions.act(h.card.id, "look", "chrome", {
      answers: withAnythingElse([], "Here it is"),
      files: [{ name: "build.log", text: LOG }],
    });
    await tick();
    const heard = lastHeard(h.crewmate);
    expect(heard).toContain("[truncated ");
    expect(heard).not.toContain(CUT_FILE_FIRSTMATE_HINT);
  });

  it("follows the pointer when a crewmate card's choice the app carries out tells the first mate", async () => {
    const h = await crewmateCard([
      {
        id: "settings",
        label: "Open settings",
        default: true,
        effect: { kind: "open", target: "settings" },
      },
      { id: "skip", label: "Skip it" },
    ]);
    const steers = h.crewmate.steer.mock.calls.length;
    const before = h.ops.length;
    h.supervisor.cardActions.act(h.card.id, "settings", "chrome", {
      answers: withAnythingElse([], "Here it is"),
      files: [{ name: "build.log", text: LOG }],
    });
    await tick();
    const told = h.ops.slice(before);
    expect(told).toHaveLength(1);
    expect(told[0]).toMatch(POINTER_THEN_HINT);
    expect(h.crewmate.steer.mock.calls.length).toBe(steers);
  });
});
