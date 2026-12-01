import { describe, expect, it } from "vitest";
import { chatFrame, customChatCall, customChatText } from "../../../tests/helpers/customApiDialect";
import { checkCustomApiModel, customModelProofMatches } from "./customApiCheck";
import { customStatedCapabilities } from "./customApiModels";
import type { CustomApiTransport } from "./customApiTransport";

const token = "FIRSTMATE_CUSTOM_API_OK";
const candidate = {
  protocol: "openai-completions",
  model: "qwen3:4b",
  baseUrl: "http://127.0.0.1:11434/v1",
  mode: "local",
  credential: { kind: "local-no-key" },
  credentialRevision: "test-revision",
  limits: { context: 32_768, output: 4_096 },
  storage: { kind: "no-store" },
  textOnly: true,
  findReasoning: true,
} as const;

function qwen(thinks: (body: Record<string, unknown>) => boolean) {
  const requests: Record<string, unknown>[] = [];
  const makeTransport = (): CustomApiTransport => ({
    async request(operation, raw) {
      if (operation !== "chat/completions" || !raw) throw new Error("Expected Chat request");
      const body = JSON.parse(raw);
      requests.push(body);
      if (body.reasoning_effort === "none") return new Response("Invalid effort", { status: 400 });
      const result = JSON.stringify(body.messages).includes('"role":"tool"');
      return new Response(
        (thinks(body) ? chatFrame({ reasoning_content: "I should echo the check text." }) : "") +
          (result
            ? customChatText(token)
            : customChatCall("firstmate_echo", JSON.stringify({ text: token }))),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    },
    assertSafeOutput() {},
    close() {},
  });
  return { requests, makeTransport };
}

function fields(requests: Record<string, unknown>[]) {
  return requests.map(({ reasoning_effort, chat_template_kwargs, enable_thinking, thinking }) => [
    reasoning_effort,
    chat_template_kwargs,
    enable_thinking,
    thinking,
  ]);
}

describe("Save discovery for an unlisted model (INF-7872 part 2)", () => {
  it("compares against an unmodified baseline, skips refusal and ignored ways, and binds the first working switch to the proof", async () => {
    const { requests, makeTransport } = qwen((body) => body.enable_thinking !== false);
    const proof = await checkCustomApiModel(candidate, undefined, makeTransport);
    const none = [undefined, undefined, undefined, undefined];
    expect(fields(requests)).toEqual([
      none,
      none,
      ["none", undefined, undefined, undefined],
      [undefined, { enable_thinking: false, preserve_thinking: true }, undefined, undefined],
      [undefined, undefined, false, undefined],
      ...Array.from({ length: 6 }, () => [undefined, undefined, true, undefined]),
    ]);
    const stated = proof.discoveredReasoning;
    expect(stated?.discovered).toBe("top-level");
    if (!stated) throw new Error("Expected a checked switch");
    expect(proof.reasonsOnItsOwn).toBe(false);
    expect(customModelProofMatches(candidate, proof)).toBe(false);
    expect(
      customModelProofMatches(
        {
          ...candidate,
          capabilities: customStatedCapabilities(candidate.protocol, stated),
        },
        proof,
      ),
    ).toBe(true);
  });

  it("keeps the baseline check when a model ignores every switch", async () => {
    const { requests, makeTransport } = qwen(() => true);
    const proof = await checkCustomApiModel(candidate, undefined, makeTransport);
    expect(requests).toHaveLength(6);
    expect(requests.at(-1)?.thinking).toEqual({ type: "disabled" });
    expect(proof.discoveredReasoning).toBeUndefined();
    expect(proof.reasonsOnItsOwn).toBe(true);
    expect(customModelProofMatches(candidate, proof)).toBe(true);
  });

  it("keeps the first field that starts reasoning for a model that does not think by default", async () => {
    const { requests, makeTransport } = qwen((body) => body.reasoning_effort !== undefined);
    const proof = await checkCustomApiModel(candidate, undefined, makeTransport);
    expect(requests.map((body) => body.reasoning_effort)).toEqual([
      undefined,
      undefined,
      "high",
      "low",
      "low",
      "medium",
      "medium",
      "high",
      "high",
    ]);
    expect(proof.discoveredReasoning?.discovered).toBe("effort");
  });
});
