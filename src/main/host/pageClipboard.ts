import { clipboard } from "electron";
import type { PageClipboard } from "./pageProtocol";

/**
 * The forms Electron reads and writes back whole. A clipboard holding any
 * other form, such as a copied file, is never emptied for a copy
 * (docs/task-browser.md, "Copy"), since nothing could put it back.
 */
const KEPT_FORMATS = new Set(["text/plain", "text/html", "text/rtf", "image/png", "image/tiff"]);

/** This computer's own clipboard, as a task's page pastes from it and copies to it. */
export const systemClipboard: PageClipboard = {
  readText: () => clipboard.readText(),
  keep: () => {
    if (!clipboard.availableFormats().every((format) => KEPT_FORMATS.has(format))) return undefined;
    const text = clipboard.readText();
    const html = clipboard.readHTML();
    const rtf = clipboard.readRTF();
    const image = clipboard.readImage();
    return () =>
      clipboard.write({
        ...(text ? { text } : {}),
        ...(html ? { html } : {}),
        ...(rtf ? { rtf } : {}),
        ...(image.isEmpty() ? {} : { image }),
      });
  },
  clear: () => clipboard.clear(),
  empty: () => clipboard.availableFormats().length === 0,
};
