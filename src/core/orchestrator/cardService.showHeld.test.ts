import { onStage } from "@shared/cards";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setup } from "../../../tests/helpers/cardServiceHarness";
import { seedTask } from "../tasks/seedTask";
import type { CardService } from "./cardService";

// INF-8284 (chosen on its card, built in INF-8285): a crewmate raised a step
// note mid-turn and kept working, so the card waited for a close-out that
// never came, and the first mate's show-card did nothing. Showing a card
// brings it up.

function onTheStack(cards: CardService, id: string): boolean {
  const card = cards.snapshot().find((c) => c.id === id);
  return card !== undefined && onStage(card) && !card.minimized;
}

describe("show-card on a crewmate card waiting for its close-out", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("brings the card up while the crewmate's turn still runs", () => {
    const f = setup();
    seedTask(f.tasks, {
      id: "t1",
      title: "Give every Claude account its own login",
      status: "running",
    });
    const cards = f.make();
    const id = cards.emitCrewmateCard(
      "t1",
      {
        id: "live-proof-steps",
        title: "Live proof: sign in with your other Claude account now",
        body: "<p>Step 1 of 5: in the browser tab Claude just opened, sign in with your other Claude account.</p>",
        actions: [],
        holdsPlace: true,
      },
      "Give every Claude account its own login",
      "Claude Opus 5.5",
    );
    expect(onTheStack(cards, id)).toBe(false);

    cards.showOpenCard(id);

    expect(onTheStack(cards, id)).toBe(true);
    expect(cards.get(id)?.awaiting).toBeUndefined();
    // Its task's timeline records the arrival once, as a close-out would.
    const raised = f.tasks
      .timeline("t1")
      .filter((event) => event.kind === "card_raised" && event.ref === id);
    expect(raised).toHaveLength(1);
    cards.dispose();
  });
});
