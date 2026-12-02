import type { Card } from "@shared/cards";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { takeCharacterNotice } from "../character/emoteSignal";
import { newCardIndex, shownEntry, stackOf, unreadAround } from "./stack";
import { useShellStore } from "./store";
import { card, DECIDE, resetShell } from "./storeTestKit";

describe('"N new" on the stack (INF-4541)', () => {
  const ready = (id: string, overrides: Partial<Card> = {}) =>
    card({ id, status: "ready", body: id, createdAt: 1_000_000_000_000, ...overrides });
  const state = () => useShellStore.getState();
  const shownId = () => shownEntry(state())?.id;
  const reset = () => {
    takeCharacterNotice();
    resetShell();
  };
  beforeEach(reset);
  afterEach(reset);

  // INF-4541: "N new" shows the first new card in the pager's order besides the shown one.
  it("shows each new card in the pager's order, then stays when no other card is new", () => {
    const a = ready("a", { actions: DECIDE, seen: true });
    const b = ready("b", { actions: DECIDE, seen: true });
    const c = ready("c", { actions: DECIDE, seen: false });
    const d = ready("d", { actions: DECIDE, seen: false });
    state().applyCards([a, b, c, d]);
    state().focusCard("b");
    expect(state().unreadCardIds).toEqual(["c", "d"]);
    state().showNewCard();
    expect(shownId()).toBe("c");
    state().showNewCard();
    expect(shownId()).toBe("d");
    state().showNewCard();
    expect(shownId()).toBe("d");
  });

  // INF-4547 review, the captain's answer: "Skip cards a press already showed until your computer
  // confirms them", with "the existing client-side optimistic prediction" (the intent table's seen).
  it("walks on through the new cards before the owner's seen marks come back", () => {
    const shared = (id: string, update = `${id}-1`) =>
      ready(id, {
        actions: DECIDE,
        lifecycleId: `${id}-life`,
        currentUpdateId: update,
        currentUpdateSeen: false,
      });
    const owners = [shared("a"), shared("b"), shared("c"), shared("d")];
    const see = (id: string) =>
      state().seeUpdate({ id, lifecycleId: `${id}-life`, currentUpdateId: `${id}-1` });
    state().applyCards(owners);
    expect(shownId()).toBe("a");
    see("a");
    state().showNewCard();
    expect(shownId()).toBe("b");
    see("b");
    state().showNewCard();
    expect(shownId()).toBe("c");
    see("c");
    expect(unreadAround(stackOf(state()), 2, state().unreadCardIds)).toEqual({
      before: 0,
      after: 1,
    });
    // The owner's list without the marks yet keeps them read.
    state().applyCards(owners);
    expect(state().unreadCardIds).toEqual(["d"]);
    state().showNewCard();
    expect(shownId()).toBe("d");
    // The owner's mark settles a sighting; a newer update voids one, and the card is new again.
    state().applyCards([
      { ...owners[0], currentUpdateSeen: true },
      { ...owners[1], currentUpdateId: "b-2" },
      owners[2],
      owners[3],
    ] as Card[]);
    expect(state().seenIntents.map((intent) => intent.card)).toEqual(["c"]);
    expect(state().unreadCardIds).toEqual(["b", "d"]);
    // A sighting the owner did not take leaves its card as the owner's last list says.
    const intent = state().seenIntents[0];
    if (!intent) throw new Error("The sighting of c is gone");
    state().unseeUpdate(intent);
    expect(state().unreadCardIds).toEqual(["b", "c", "d"]);
  });

  // INF-4547 review: with no sighting at all (the owner out of reach, or a card left before it
  // drew), each press still reaches a new card it has not shown. INF-8231 gap 6, the captain's
  // pick "Change the code: the Mac stops after one pass too": once each new card was shown it
  // stops rather than going round, so seen marks that never land cannot keep it looping.
  it("shows each new card once and then stops, with no sightings", () => {
    const shared = (id: string) =>
      ready(id, {
        actions: DECIDE,
        lifecycleId: `${id}-life`,
        currentUpdateId: `${id}-1`,
        currentUpdateSeen: false,
      });
    state().applyCards([shared("a"), shared("b"), shared("c"), shared("d")]);
    const pressed: (string | undefined)[] = [];
    for (let i = 0; i < 5; i++) {
      state().showNewCard();
      pressed.push(shownId());
    }
    expect(pressed).toEqual(["b", "c", "d", "d", "d"]);
    expect(state().unreadCardIds).toEqual(["a", "b", "c", "d"]);
    const shown = stackOf(state());
    expect(newCardIndex(shown, state().cardIndex, state().unreadCardIds, state().newShownIds)).toBe(
      -1,
    );
  });

  // INF-8231 gap 6, as the phone's rule (docs/ios.md, INF-7399): a card update that arrives after
  // the pass is new to "N new" again, and so is a card that arrives new after it.
  it("shows a card again after the pass once a newer update of it arrives, and a card new since", () => {
    const shared = (id: string, update = `${id}-1`) =>
      ready(id, {
        actions: DECIDE,
        lifecycleId: `${id}-life`,
        currentUpdateId: update,
        currentUpdateSeen: false,
      });
    state().applyCards([shared("a"), shared("b"), shared("c")]);
    state().showNewCard();
    state().showNewCard();
    state().showNewCard();
    expect(shownId()).toBe("c");
    state().applyCards([shared("a"), shared("b", "b-2"), shared("c"), shared("e")]);
    state().showNewCard();
    expect(shownId()).toBe("b");
    state().showNewCard();
    expect(shownId()).toBe("e");
    state().showNewCard();
    expect(shownId()).toBe("e");
  });
});
