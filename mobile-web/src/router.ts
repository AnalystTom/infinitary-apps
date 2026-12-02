import { useSyncExternalStore } from "react";

export const LANE_IDS = ["waiting", "working", "queued", "backlog", "done"] as const;
export type Lane = (typeof LANE_IDS)[number];

export type Place =
  | { screen: "chat" }
  | { screen: "cards" }
  | { screen: "tasks"; lane?: Lane }
  | { screen: "activity" }
  | { screen: "card"; id: string }
  | { screen: "task"; key: string };

function isLane(value: string): value is Lane {
  return (LANE_IDS as readonly string[]).includes(value);
}

function placeOf(hash: string): Place {
  const [screen = "", value = ""] = hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
  if (screen === "card" && value) return { screen, id: value };
  if (screen === "task" && value) return { screen, key: value };
  if (screen === "tasks") return isLane(value) ? { screen, lane: value } : { screen };
  if (screen === "cards" || screen === "activity") return { screen };
  return { screen: "chat" };
}

export function hrefOf(place: Place): string {
  if (place.screen === "card") return `#/card/${encodeURIComponent(place.id)}`;
  if (place.screen === "task") return `#/task/${encodeURIComponent(place.key)}`;
  if (place.screen === "tasks") return place.lane ? `#/tasks/${place.lane}` : "#/tasks";
  return place.screen === "chat" ? "#/" : `#/${place.screen}`;
}

export function navigate(place: Place) {
  window.location.hash = hrefOf(place);
}

let currentHash = window.location.hash;
let current = placeOf(currentHash);

export function usePlace(): Place {
  return useSyncExternalStore(
    (listener) => {
      const onChange = () => {
        if (window.location.hash !== currentHash) {
          currentHash = window.location.hash;
          current = placeOf(currentHash);
        }
        listener();
      };
      window.addEventListener("hashchange", onChange);
      return () => window.removeEventListener("hashchange", onChange);
    },
    () => current,
  );
}
