import type { CustomApiView } from "@shared/customApi";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { CustomApiForm } from "../../src/renderer/src/accounts/CustomApiForm";
import { fakeBridge } from "./bridge";
import { shown } from "./devicesTab";

// INF-7872, part 1 of its approved plan: a model whose check saw it reason with
// no reasoning level sent says Reasons on its own where its line is, in the
// Settings list and on the connection form, for as long as that check stands.

/** A local Ollama connection whose qwen3:4b thought unasked during Save's check. */
const SAVED: CustomApiView = {
  accountId: "local-ollama",
  label: "Local Ollama",
  baseUrl: "http://127.0.0.1:11434/v1",
  mode: "local",
  protocol: "openai-completions",
  keyPresent: false,
  noKey: true,
  headers: [],
  enabled: true,
  allowStorageDefault: false,
  certificates: [],
  models: [
    {
      id: "qwen3:4b",
      context: 32_768,
      output: 8192,
      checked: true,
      reasonsOnItsOwn: true,
      state: "checked",
    },
    {
      id: "plain-model",
      context: 32_768,
      output: 8192,
      checked: true,
      reasonsOnItsOwn: false,
      state: "checked",
    },
  ],
};

function line(within: Element, id: string): Element {
  const found = within.querySelector(`[data-custom-model-row="${id}"]`);
  if (!found) throw new Error(`No line for ${id}`);
  return found;
}

test("the form's line says Reasons on its own while its check stands", async () => {
  const bridge = fakeBridge({ "inf:accounts:custom:profiles": [] });
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  root.render(<CustomApiForm original={SAVED} onClose={() => root.render(null)} />);
  try {
    await shown(".fm-custom-body");
    expect(line(mount, "qwen3:4b").textContent).toContain("Reasons on its own");
    expect(line(mount, "plain-model").textContent).not.toContain("Reasons on its own");

    // Editing the model ID leaves no check standing, so the line says nothing more.
    const id = line(mount, "qwen3:4b").querySelector<HTMLInputElement>(
      'input[aria-label="Model ID"]',
    );
    if (!id) throw new Error("No Model ID field");
    await userEvent.fill(id, "qwen3:8b");
    await expect
      .poll(() => line(mount, "qwen3:8b").textContent)
      .not.toContain("Reasons on its own");
  } finally {
    root.unmount();
    mount.remove();
  }
});
