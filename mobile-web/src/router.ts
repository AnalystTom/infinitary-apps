import { useSyncExternalStore } from "react";

export type Place =
  | { screen: "home" }
  | { screen: "tasks" }
  | { screen: "activity" }
  | { screen: "card"; id: string }
  | { screen: "task"; key: string };

function placeOf(hash: string): Place {
  const [screen = "", value = ""] = hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
  if (screen === "card" && value) return { screen, id: value };
  if (screen === "task" && value) return { screen, key: value };
  if (screen === "tasks" || screen === "activity") return { screen };
  return { screen: "home" };
}

export function hrefOf(place: Place): string {
  if (place.screen === "card") return `#/card/${encodeURIComponent(place.id)}`;
  if (place.screen === "task") return `#/task/${encodeURIComponent(place.key)}`;
  return `#/${place.screen === "home" ? "" : place.screen}`;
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
