import { expect, type Page, test } from "@playwright/test";
import { ANNOTATE, POINT_AT } from "../../src/shared/cardNotes";
import * as m from "../../src/shared/i18n/messages.generated";
import { cardBody, cardBodyElement } from "./frames";
import { launchApp } from "./launch";
import { atRest } from "./layout";
import { mainProcessSettled } from "./mainProcess";
import { promptInput } from "./prompt";
import {
  POINTER_COPY_PARAGRAPH,
  POINTER_COPY_PROMPT,
  POINTER_COPY_TITLE,
  pointerCopy,
} from "./scenarios/pointerCopy";
import { shownCard } from "./stack";
import { focusOn, pressKey, untilFocused } from "./windowKeys";
import {
  clipboardWords,
  holdOnClipboard,
  pickInMenu,
  rightClickAt,
  shownMenus,
  watchWindowMenus,
} from "./windowMenu";

/** Words already on the clipboard, which no copy in this journey writes. */
const EARLIER_WORDS = "words copied before the journey";
/** What the captain types in the message box before pasting into it. */
const TYPED = "About the card: ";

/**
 * Intent: INF-7969's approved plan, part pointer-copy. A right-click on selected words anywhere in
 * the window opens the window's own menu with Copy, a right-click in a text field adds Cut, Paste
 * and Select all, a right-click on nothing opens none, and Copy beside a card's Annotate copies the
 * selected words whole, as the copy key does, not the note's shortened excerpt.
 * Portable: the system clipboard only on the disposable Linux CI desktop (`watchWindowMenus`).
 */
test("selected words copy with the pointer: Copy beside Annotate and the window's right-click menu", async () => {
  const a = await launchApp({ withMockProvider: true, scenarios: [pointerCopy()] });
  try {
    const prompt = promptInput(a.page);
    await prompt.fill(POINTER_COPY_PROMPT);
    await pressKey(prompt, "Enter");
    await expect(shownCard(a.page, POINTER_COPY_TITLE)).toBeVisible();
    await mainProcessSettled(a.app);
    await watchWindowMenus(a.app);
    await holdOnClipboard(a.app, EARLIER_WORDS);
    const frame = cardBody(a.page, POINTER_COPY_TITLE);
    const paragraph = frame.locator("p").first();

    // A right-click on nothing selected, outside a text field, opens no menu.
    const empty = await frameCorner(a.page);
    const rightClicks = await countRightClicks(a.page);
    await rightClickAt(a.page, empty);
    await expect.poll(rightClicks).toBe(1);
    await mainProcessSettled(a.app);
    expect(await shownMenus(a.app)).toEqual([]);

    // Selected words offer Copy beside Annotate; Copy copies all of them, past a note's excerpt.
    await focusOn(cardBodyElement(a.page, POINTER_COPY_TITLE));
    await paragraph.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(range);
    });
    await paragraph.dispatchEvent("pointerup");
    const copy = a.page.getByRole("button", { name: new RegExp(`^${m.cardNoteCopy()}`) });
    await copy.click();
    await expect(
      a.page.getByRole("button", { name: new RegExp(`^${m.cardNoteCopied()}`) }),
    ).toBeVisible();
    await expect.poll(() => clipboardWords(a.app)).toBe(POINTER_COPY_PARAGRAPH);
    // The words stay selected, and Annotate still opens the note on them.
    const stillSelected = await frame.locator("body").evaluate(() => getSelection()?.toString());
    expect(stillSelected).toBe(POINTER_COPY_PARAGRAPH);

    // A right-click on the selected words opens the window's menu with Copy alone.
    await holdOnClipboard(a.app, EARLIER_WORDS);
    await rightClickAt(a.page, await wordsCenter(a.page));
    await expect.poll(() => shownMenus(a.app)).toEqual([[{ id: "copy", enabled: true }]]);
    await pickInMenu(a.app, "copy");
    await expect.poll(() => clipboardWords(a.app)).toBe(POINTER_COPY_PARAGRAPH);
    await paragraph.dispatchEvent("pointerup");
    await a.page.getByRole("button", { name: new RegExp(`^${ANNOTATE}`) }).click();
    await expect(a.page.getByRole("dialog", { name: new RegExp(`^${ANNOTATE} `) })).toBeVisible();
    await pressKey(a.page.getByRole("dialog", { name: new RegExp(`^${ANNOTATE} `) }), "Escape");
    // The closed editor hands focus back to Point at a frame later, which would take it from the field.
    await untilFocused(a.page.getByRole("button", { name: new RegExp(`^${POINT_AT}`) }));

    // In a text field the menu holds Cut, Copy, Paste and Select all as the field allows them,
    // and Paste puts the copied words at the caret.
    await prompt.fill(TYPED);
    await focusOn(prompt);
    const field = await prompt.boundingBox();
    if (!field) throw new Error("the message box has no box");
    await rightClickAt(a.page, { x: field.x + field.width - 60, y: field.y + field.height / 2 });
    await expect.poll(async () => (await shownMenus(a.app)).length).toBe(2);
    const fieldMenu = (await shownMenus(a.app))[1];
    expect(fieldMenu?.map((row) => (row === "separator" ? row : row.id))).toEqual([
      "cut",
      "copy",
      "paste",
      "separator",
      "select-all",
    ]);
    // Nothing is selected in the field, so there is nothing to cut or copy. Whether Paste can
    // be picked follows what the computer's own clipboard holds, which this journey leaves alone.
    const can = (id: string) =>
      fieldMenu?.some((row) => row !== "separator" && row.id === id && row.enabled);
    expect([can("cut"), can("copy"), can("select-all")]).toEqual([false, false, true]);
    await pickInMenu(a.app, "paste");
    await expect(prompt).toHaveValue(`${TYPED}${POINTER_COPY_PARAGRAPH}`);
  } finally {
    await a.close();
  }
});

/** A point in the card's body below its words, where a right-click lands on nothing. */
async function frameCorner(page: Page): Promise<{ x: number; y: number }> {
  await atRest(cardBodyElement(page, POINTER_COPY_TITLE));
  const box = await cardBodyElement(page, POINTER_COPY_TITLE).boundingBox();
  if (!box) throw new Error("the card's body has no box");
  return { x: box.x + box.width - 8, y: box.y + box.height - 4 };
}

/** The middle of the card's first paragraph, in the window's own coordinates. */
async function wordsCenter(page: Page): Promise<{ x: number; y: number }> {
  await atRest(cardBodyElement(page, POINTER_COPY_TITLE));
  const box = await cardBodyElement(page, POINTER_COPY_TITLE).boundingBox();
  const words = await cardBody(page, POINTER_COPY_TITLE)
    .locator("p")
    .first()
    .evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
  if (!box) throw new Error("the card's body has no box");
  return { x: box.x + words.x, y: box.y + words.y };
}

/** Counts the right-clicks the card's body hears from now on, so a journey knows one landed. */
async function countRightClicks(page: Page): Promise<() => Promise<number>> {
  const body = cardBody(page, POINTER_COPY_TITLE).locator("body");
  await body.evaluate(() => {
    const own = window as { rightClicks?: number };
    own.rightClicks = 0;
    addEventListener("contextmenu", () => {
      own.rightClicks = (own.rightClicks ?? 0) + 1;
    });
  });
  return () => body.evaluate(() => (window as { rightClicks?: number }).rightClicks ?? 0);
}
