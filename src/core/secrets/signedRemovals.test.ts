import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import { decisionMessage } from "./approvals";
import type { ApprovalDevice, Rule } from "./authority";
import { ProtectedSecrets } from "./protected";

// INF-7970, signed removals: only current, single-use approval of an exact removal may change authority.
async function setup() {
  let now = Date.now();
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const device: ApprovalDevice = {
    device: "planning-mac-key",
    label: "Planning Mac",
    paired: "planning-mac-window",
    generation: 2,
    publicKey: keys.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
  };
  const rule: Rule = { id: "staging-deploy", effect: "ask", secret: "staging-deploy" };
  const backend = await ProtectedSecrets.open({
    dir: scratchDir("signed-removals-"),
    custody: disposableCustody(),
    initialize: true,
    environment: hostEnv,
    authentication: { available: async () => true, confirm: async () => true },
    now: () => now,
  });
  async function localSave(rules: Rule[], devices: ApprovalDevice[]) {
    const proposal = backend.proposeAuthority({ rules, devices });
    if (!proposal) throw new Error("No local authority");
    const proof = await backend.confirmAuthority(proposal.digest, now + 1_000, "Save authority");
    expect(await backend.saveAuthority(proposal.authority, proof)).toBe("stored");
  }
  await localSave([rule], [device]);
  const propose = (rules: Rule[], devices: ApprovalDevice[]) =>
    backend.proposeAuthorityRemoval({ rules, devices }, "planning-mac-window", now + 300_000);
  const removeRule = () => {
    const proposal = propose([], [device]);
    if (!proposal) throw new Error("No removal proposal");
    return proposal;
  };
  type Challenge = ReturnType<typeof removeRule>["challenge"];
  function signed(challenge: Challenge, generation = 2) {
    return {
      kind: "remote" as const,
      device: device.device,
      generation,
      nonce: challenge.nonce,
      signature: sign(
        "sha256",
        Buffer.from(decisionMessage({ ...challenge, device: device.device, generation })),
        keys.privateKey,
      ).toString("base64"),
    };
  }
  return {
    backend,
    device,
    rule,
    localSave,
    propose,
    removeRule,
    signed,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("Signed authority removals", () => {
  it("cannot issue a challenge for an added rule or approval device disguised as a removal", async () => {
    const { backend, device, rule, propose } = await setup();
    expect(propose([{ ...rule, id: "different-decision" }], [])).toBeUndefined();
    expect(propose([], [{ ...device, device: "different-device" }])).toBeUndefined();
    expect(backend.authority()).toMatchObject({ rules: [rule], devices: [device] });
  });

  it("rejects unsigned, expired, and old-generation proofs, then saves one exact signed removal", async () => {
    const { backend, device, rule, removeRule, signed, advance } = await setup();
    const expired = removeRule();
    advance(300_000);
    expect(await expired.save(signed(expired.challenge))).toBe(false);
    const current = removeRule();
    expect(await current.save(undefined)).toBe(false);
    expect(await current.save(signed(current.challenge, 1))).toBe(false);
    expect(backend.authority()).toMatchObject({ rules: [rule], devices: [device] });
    const proof = signed(current.challenge);
    expect(await current.save(proof)).toBe(true);
    expect(await current.save(proof)).toBe(false);
    expect(backend.authority()).toMatchObject({ rules: [], devices: [device] });
  });

  it("rejects a valid signature after its device is removed or authority moves", async () => {
    const { backend, rule, device, removeRule, signed, localSave } = await setup();
    const stale = removeRule();
    await localSave([rule], [device]);
    expect(await stale.save(signed(stale.challenge))).toBe(false);
    const removed = removeRule();
    await localSave([rule], []);
    expect(await removed.save(signed(removed.challenge))).toBe(false);
    expect(backend.authority()).toMatchObject({ rules: [rule], devices: [] });
  });
});
