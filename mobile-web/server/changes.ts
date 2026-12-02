import type { ServerResponse } from "node:http";
import type { Axi } from "./axi.ts";

type Change = { channel: string; summary?: string };
type WatchAnswer = { cursor: string; changes: Change[]; reloaded?: boolean };
export type ChangeGroup = "cards" | "tasks" | "activity";

function groupOf(change: Change): ChangeGroup | null {
  if (change.channel.startsWith("inf:cards")) return "cards";
  if (change.channel.startsWith("inf:tasks")) return "tasks";
  if (change.channel !== "inf:event") return null;
  const type = /"type":"([^"]+)"/.exec(change.summary ?? "")?.[1] ?? "";
  return type.endsWith("_delta") ? null : "activity";
}

const WATCH_SECONDS = "20";
const RETRY_MS = 3_000;
const HEARTBEAT_MS = 15_000;

export function createChangeFeed(axi: Axi) {
  const listeners = new Set<ServerResponse>();
  let running = false;

  function send(event: string, data: unknown) {
    const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const listener of listeners) listener.write(frame);
  }

  async function loop() {
    running = true;
    let cursor: string | undefined;
    while (listeners.size > 0) {
      try {
        const answer: WatchAnswer = await axi({
          command: "watch",
          flags: {
            "--for": cursor ? WATCH_SECONDS : "0",
            "--only": "cards,tasks,activity",
            ...(cursor ? { "--after": cursor } : {}),
          },
          timeoutMs: 120_000,
        });
        const changedSince = cursor !== undefined;
        cursor = answer.cursor;
        const groups = new Set(answer.changes.map(groupOf).filter((group) => group !== null));
        if (answer.reloaded) for (const group of ["cards", "tasks", "activity"] as const) groups.add(group);
        if (changedSince && groups.size > 0) send("changed", { groups: [...groups] });
        send("status", { live: true });
      } catch {
        send("status", { live: false });
        cursor = undefined;
        await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
      }
    }
    running = false;
  }

  return function attach(response: ServerResponse) {
    response.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-store",
      connection: "keep-alive",
    });
    response.write("retry: 3000\n\n");
    listeners.add(response);
    const heartbeat = setInterval(() => response.write(": beat\n\n"), HEARTBEAT_MS);
    response.on("close", () => {
      clearInterval(heartbeat);
      listeners.delete(response);
    });
    if (!running) void loop();
  };
}
