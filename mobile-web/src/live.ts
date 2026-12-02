import type { QueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";

type LiveState = "connecting" | "live" | "offline";
type ChangeGroup = "cards" | "tasks" | "activity";

const QUERIES_BY_GROUP: Record<ChangeGroup, string[]> = {
  cards: ["cards", "card", "thread", "conversation"],
  tasks: ["tasks", "task", "crewmate"],
  activity: ["activity", "conversation", "crewmate"],
};

let state: LiveState = "connecting";
const listeners = new Set<() => void>();

function setState(next: LiveState) {
  if (next === state) return;
  state = next;
  for (const listener of listeners) listener();
}

export function startLiveUpdates(queryClient: QueryClient) {
  const source = new EventSource("/api/changes");
  let pending: ReturnType<typeof setTimeout> | undefined;
  const stale = new Set<string>();
  source.addEventListener("changed", (event) => {
    const { groups } = JSON.parse((event as MessageEvent<string>).data) as { groups: ChangeGroup[] };
    for (const group of groups) for (const key of QUERIES_BY_GROUP[group] ?? []) stale.add(key);
    clearTimeout(pending);
    pending = setTimeout(() => {
      const keys = [...stale];
      stale.clear();
      void queryClient.invalidateQueries({ predicate: (query) => keys.includes(String(query.queryKey[0])) });
    }, 300);
  });
  source.addEventListener("status", (event) => {
    const live = (JSON.parse((event as MessageEvent<string>).data) as { live: boolean }).live;
    setState(live ? "live" : "offline");
  });
  source.addEventListener("error", () => setState("offline"));
  window.addEventListener("online", () => void queryClient.invalidateQueries());
}

export function useLiveState(): LiveState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}
