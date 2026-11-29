import { describe, expect, it } from "vitest";
import { type FakePage, harness } from "../../../tests/helpers/taskBrowserStandIn";

/**
 * Copying from a task's browser (docs/task-browser.md, "Copy"), against the
 * stand-in host. The captain's words: "currently i can't copy some text from
 * within a task browser to my desktop". A site's own copy button may write
 * the clipboard only while the captain holds the browser, never while the
 * crewmate drives; and what the page copies comes back to his window when
 * that window is on another computer. The host's real guard, grants and
 * clipboard are driven on both engines by the task's recorded harness.
 */

const URL = "https://docs.example/";

async function open() {
  const h = harness();
  await h.browsers.forTask("t1").navigate({ url: URL });
  const page = h.pages[0] as FakePage;
  const handle = { session: h.browsers.session, generation: 1 };
  return { ...h, page, handle };
}

describe('a site\'s copy button (docs/task-browser.md, "Copy")', () => {
  it("may write the clipboard from Take control until Return control, and never while the crewmate drives", async () => {
    const { browsers, page, handle } = await open();
    expect(page.copies).toBe(false);
    expect(await browsers.takeControl("t1", handle)).toEqual({ ok: true });
    expect(page.copies).toBe(true);
    expect(await browsers.returnControl("t1", handle)).toEqual({ ok: true });
    expect(page.copies).toBe(false);
  });
});

describe('a copy for a window on another computer (docs/task-browser.md, "Copy")', () => {
  it("asks the page for its copy and answers it when the captain's window is elsewhere", async () => {
    const { browsers, page, handle } = await open();
    browsers.captainAt("t1", false);
    await browsers.takeControl("t1", handle);
    page.inputAnswer = { copied: "the words he copied" };
    const copy = {
      kind: "key",
      type: "down",
      key: "c",
      code: "KeyC",
      keyCode: 67,
      modifiers: 4,
      command: "copy",
    } as const;
    expect(await browsers.captainInput("t1", copy)).toEqual({
      ok: true,
      copied: "the words he copied",
    });
    expect(page.carried).toEqual([true]);
  });

  it("leaves the copy on this computer's clipboard when his window is here", async () => {
    const { browsers, page, handle } = await open();
    browsers.captainAt("t1", true);
    await browsers.takeControl("t1", handle);
    await browsers.captainInput("t1", {
      kind: "pointer",
      type: "up",
      x: 10,
      y: 10,
      button: "left",
      clickCount: 1,
      modifiers: 0,
    });
    expect(page.carried).toEqual([false]);
  });

  it("answers a right click the page left to the browser, so the view shows its own menu", async () => {
    const { browsers, page, handle } = await open();
    await browsers.takeControl("t1", handle);
    page.inputAnswer = { menu: true };
    expect(
      await browsers.captainInput("t1", {
        kind: "pointer",
        type: "up",
        x: 10,
        y: 10,
        button: "right",
        clickCount: 1,
        modifiers: 0,
      }),
    ).toEqual({ ok: true, menu: true });
  });
});
