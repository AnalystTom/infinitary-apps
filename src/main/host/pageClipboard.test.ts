import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Which clipboards a carried copy key may empty and put back
 * (docs/task-browser.md, "Copy"). The review of the captain's copy fix
 * found a copy of nothing dropping forms Electron does not list and
 * rewriting a secret whose timed clear then never ran; its live proof found
 * the put-back adding a second charset tag to the HTML. The stand-in is the
 * Mac's pasteboard as Electron reads it: its raw types, of which Electron
 * lists only the ones Chromium knows.
 */

const pasteboard = new Map<string, string>();
const CHARSET = "<meta charset='utf-8'>";
/** The raw types Electron names, by the name it lists them under. */
const LISTED: Record<string, string> = {
  "public.utf8-plain-text": "text/plain",
  "public.html": "text/html",
};

vi.mock("electron", () => ({
  clipboard: {
    availableFormats: () => [...pasteboard.keys()].flatMap((type) => LISTED[type] ?? []),
    has: (type: string) => pasteboard.has(type),
    readText: () => pasteboard.get("public.utf8-plain-text") ?? "",
    readHTML: () => pasteboard.get("public.html") ?? "",
    readRTF: () => "",
    readImage: () => ({ isEmpty: () => true }),
    clear: () => pasteboard.clear(),
    write: (data: { text?: string; html?: string }) => {
      pasteboard.clear();
      if (data.text) pasteboard.set("public.utf8-plain-text", data.text);
      // As Chromium writes HTML on a Mac, which the live proof read back.
      if (data.html) pasteboard.set("public.html", `${CHARSET}${data.html}`);
    },
  },
}));

const { systemClipboard } = await import("./pageClipboard");

beforeEach(() => pasteboard.clear());

describe("a carried copy key's put-back", () => {
  it("puts back the words and formatting the clipboard held, as they were", () => {
    pasteboard.set("public.utf8-plain-text", "meeting at noon");
    pasteboard.set("public.html", `${CHARSET}<b>meeting at noon</b>`);
    const putBack = systemClipboard.keep();
    systemClipboard.clear();
    putBack?.();
    expect(Object.fromEntries(pasteboard)).toEqual({
      "public.utf8-plain-text": "meeting at noon",
      "public.html": `${CHARSET}<b>meeting at noon</b>`,
    });
  });

  it("never takes a clipboard holding only another program's own form", () => {
    pasteboard.set("com.example.sketch.layers", "three layers");
    expect(systemClipboard.keep()).toBeUndefined();
  });

  it("never takes a secret a password manager marked concealed", () => {
    pasteboard.set("public.utf8-plain-text", "correct horse battery staple");
    pasteboard.set("org.nspasteboard.ConcealedType", "");
    expect(systemClipboard.keep()).toBeUndefined();
  });

  it("never takes words marked transient", () => {
    pasteboard.set("public.utf8-plain-text", "a one-time code");
    pasteboard.set("org.nspasteboard.TransientType", "");
    expect(systemClipboard.keep()).toBeUndefined();
  });
});
