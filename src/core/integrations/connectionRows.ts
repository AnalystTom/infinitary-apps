import { createHash, randomUUID } from "node:crypto";
import * as m from "@shared/i18n/messages.generated";
import type { IntegrationConnection } from "./binding";
import { IntegrationRefusal } from "./serviceTypes";
import type { IntegrationSettingsStore } from "./store";
import { actionSignature } from "./yeses";

type ConnectionRow = { connection: IntegrationConnection; ref: string };

/**
 * Which connection each id stands for (docs/integrations.md, "Which
 * connection"), so a kept request or rule never follows a reused id to
 * another connection (INF-947). A connection first seen gets a new
 * reference; a rename or a renewal keeps it, and a removal through this
 * service forgets it. A connection that answers for an account other
 * than the one it was first signed in as is another connection.
 */
export function reconcileConnectionRows(
  store: IntegrationSettingsStore,
  rows: ConnectionRow[],
): void {
  const refs = store.connections();
  let changed = false;
  for (const row of rows) {
    const { id, account } = row.connection;
    const known = refs[id];
    if (!known || (known.account !== null && account !== null && known.account !== account)) {
      refs[id] = { ref: `c-${randomUUID()}`, account };
      changed = true;
    } else if (known.account === null && account !== null) {
      refs[id] = { ...known, account };
      changed = true;
    }
    row.ref = refs[id]?.ref ?? "";
  }
  if (changed) store.writeConnections(refs);

  // Forget invalidated grants, not just ignore them: changing a tool back must ask again.
  const all = store.approvals();
  const valid: Record<string, Record<string, string>> = {};
  for (const row of rows)
    for (const spec of row.connection.actions) {
      if (all[row.ref]?.[spec.name] === actionSignature(spec)) {
        const actions = valid[row.ref] ?? {};
        actions[spec.name] = actionSignature(spec);
        valid[row.ref] = actions;
      }
    }
  if (JSON.stringify(all) !== JSON.stringify(valid))
    pruneInactiveGrants(() => store.writeApprovals(valid));
}

export function commandRevision(row: ConnectionRow): string {
  return createHash("sha256")
    .update(JSON.stringify([row.ref, row.connection.runs]))
    .digest("hex");
}

export function replaceCommand(
  store: IntegrationSettingsStore,
  row: ConnectionRow,
  save: () => void,
): void {
  const { id } = row.connection;
  const refs = store.connections();
  const earlier = refs[id];
  if (!earlier || earlier.ref !== row.ref)
    throw new IntegrationRefusal(m.integrationsMcpEditChanged());
  // Older builds only fence grants by reference. Rotate it before publishing the
  // new program, so an interruption between files can only lose authority.
  store.writeConnections({ ...refs, [id]: { ...earlier, ref: `c-${randomUUID()}` } });
  try {
    save();
  } catch (error) {
    store.writeConnections(refs);
    throw error;
  }
}

/** Authority is checked on read; a failed disk cleanup is retried on the next read. */
export function pruneInactiveGrants(prune: () => void): void {
  try {
    prune();
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error)) throw error;
    console.warn("[integrations] could not prune inactive grants; will retry");
  }
}
