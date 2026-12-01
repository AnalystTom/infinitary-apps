import { randomUUID } from "node:crypto";
import type { IntegrationConnection } from "./binding";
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

  const marks = store.ruleMarks();
  for (const row of rows) {
    const commandMark = marks[row.ref]?.[""];
    if (commandMark)
      row.connection = {
        ...row.connection,
        actions: row.connection.actions.map((spec) => ({ ...spec, commandMark })),
      };
  }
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
  if (JSON.stringify(all) !== JSON.stringify(valid)) store.writeApprovals(valid);
}
