import type { ElectronApplication, Page } from "@playwright/test";
import { readInMain } from "./mainProcess";

/** A row of a menu the window popped: an item with whether it can be picked, or the line between items. */
export type ShownRow = { id: string; enabled: boolean } | "separator";

type Watch = {
  menus: Electron.Menu[];
  held: () => Promise<string>;
  hold: (words: string) => Promise<void>;
};

/**
 * Watches the window's own right-click menus (docs/keyboard.md, "Copy with the pointer") from the
 * main process: each menu the window pops is kept for `shownMenus` and `pickInMenu` and drawn
 * nowhere, since a native menu would hold the main process until it closes.
 *
 * The window's copy and paste commands reach the system clipboard only on the disposable Linux
 * CI desktop. Anywhere else they go through a private clipboard here, so a run never reads or
 * replaces the clipboard of the computer it runs on: copy keeps the selection of the frame
 * holding focus, as the system's copy would, and paste types those words where the caret is.
 */
export async function watchWindowMenus(app: ElectronApplication): Promise<void> {
  const system = process.platform === "linux" && process.env.CI === "true";
  await app.evaluate(({ BrowserWindow, Menu, clipboard }, system) => {
    const contents = BrowserWindow.getAllWindows()[0]?.webContents;
    if (!contents) throw new Error("no window to watch");
    const watch: Watch = {
      menus: [],
      held: async () => clipboard.readText(),
      hold: async (words) => clipboard.writeText(words),
    };
    Menu.prototype.popup = function (this: Electron.Menu) {
      watch.menus.push(this);
    };
    if (!system) {
      let held = "";
      let copying: Promise<unknown> = Promise.resolve();
      watch.held = async () => {
        await copying;
        return held;
      };
      watch.hold = async (words) => {
        held = words;
      };
      contents.copy = () => {
        copying = (contents.focusedFrame ?? contents.mainFrame)
          .executeJavaScript("getSelection().toString()")
          .then((words: unknown) => {
            held = String(words);
          });
      };
      contents.paste = () => {
        void (contents.focusedFrame ?? contents.mainFrame).executeJavaScript(
          `document.execCommand("insertText", false, ${JSON.stringify(held)})`,
        );
      };
    }
    (globalThis as { windowMenuWatch?: Watch }).windowMenuWatch = watch;
  }, system);
}

/** Every menu the window popped since `watchWindowMenus`, in order, each as its rows. */
export function shownMenus(app: ElectronApplication): Promise<ShownRow[][]> {
  return readInMain(() =>
    app.evaluate(() => {
      const watch = (globalThis as { windowMenuWatch?: Watch }).windowMenuWatch;
      if (!watch) throw new Error("watchWindowMenus first");
      return watch.menus.map((menu) =>
        menu.items.map(
          (item): ShownRow =>
            item.type === "separator" ? "separator" : { id: item.id, enabled: item.enabled },
        ),
      );
    }),
  );
}

/** Picks the item `id` in the newest menu the window popped, as the person's click would. */
export async function pickInMenu(app: ElectronApplication, id: string): Promise<void> {
  await app.evaluate((_, id) => {
    const watch = (globalThis as { windowMenuWatch?: Watch }).windowMenuWatch;
    const item = watch?.menus.at(-1)?.getMenuItemById(id);
    if (!item) throw new Error(`no ${id} in the window's newest menu`);
    item.click();
  }, id);
}

/** The words the window's copy command last put on the clipboard. */
export function clipboardWords(app: ElectronApplication): Promise<string> {
  return readInMain(() =>
    app.evaluate(() => {
      const watch = (globalThis as { windowMenuWatch?: Watch }).windowMenuWatch;
      if (!watch) throw new Error("watchWindowMenus first");
      return watch.held();
    }),
  );
}

/** Puts `words` on the clipboard, so a later copy that copied nothing cannot pass for one that did. */
export async function holdOnClipboard(app: ElectronApplication, words: string): Promise<void> {
  await app.evaluate((_, words) => {
    const watch = (globalThis as { windowMenuWatch?: Watch }).windowMenuWatch;
    if (!watch) throw new Error("watchWindowMenus first");
    return watch.hold(words);
  }, words);
}

/** A right click at a point of the window, as the person's pointer gives one. */
export async function rightClickAt(page: Page, point: { x: number; y: number }): Promise<void> {
  await page.mouse.click(point.x, point.y, { button: "right" });
}
