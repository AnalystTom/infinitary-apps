import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const TEST_PORT = 47719;
export const TEST_LOGIN = "captain@example.com";
export const STATE_PATH = resolve(dirname(fileURLToPath(import.meta.url)), "../.state/state.json");

type Card = {
  id: string;
  kind: string;
  title: string;
  from: string;
  body: string;
  actions: { id: string; label: string; recommended: boolean }[];
  questions: { name: string; kind: string; options: string }[];
  version?: string;
  thread: { who: string; at: string; text: string }[];
};

type Task = {
  key: string;
  title: string;
  status: string;
  lane: string;
  activity: string;
  goal: string;
  blocked_by: string[];
  crew: { at: string; kind: string; text: string }[];
};

export type World = {
  version: number;
  cards: Card[];
  tasks: Task[];
  activity: { when: string; kind: string; text: string; task: string }[];
  rounds: unknown[];
  pressed: { card: string; action: string; version?: string; answers: string[] }[];
  sayDelayMs?: number;
};

export const decisionCard: Card = {
  id: "card-deploy",
  kind: "decision",
  title: "Ship the pricing page today?",
  from: "WEB-3",
  body: "The pricing page passes its checks. Ship it now or hold for copy review.",
  actions: [
    { id: "ship", label: "Ship it", recommended: true },
    { id: "hold", label: "Hold", recommended: false },
  ],
  questions: [{ name: "region", kind: "radio", options: "eu|us" }],
  version: "offer-7",
  thread: [],
};

export const workingTask: Task = {
  key: "WEB-3",
  title: "Build the pricing page",
  status: "working",
  lane: "working",
  activity: "running",
  goal: "A pricing page with three plans.",
  blocked_by: [],
  crew: [{ at: new Date().toISOString(), kind: "tool", text: "Ran the checks" }],
};

export function seed(world: Partial<World> = {}) {
  mkdirSync(dirname(STATE_PATH), { recursive: true });
  rmSync(`${STATE_PATH}.down`, { force: true });
  rmSync(`${STATE_PATH}.calls`, { force: true });
  const full: World = { version: 1, cards: [], tasks: [], activity: [], rounds: [], pressed: [], ...world };
  writeFileSync(STATE_PATH, JSON.stringify(full, null, 2));
}

export function readWorld(): World {
  return JSON.parse(readFileSync(STATE_PATH, "utf8")) as World;
}

export function change(update: (world: World) => void) {
  const world = readWorld();
  update(world);
  world.version += 1;
  writeFileSync(STATE_PATH, JSON.stringify(world, null, 2));
}

export function takeDown(down: boolean) {
  if (down) writeFileSync(`${STATE_PATH}.down`, "");
  else rmSync(`${STATE_PATH}.down`, { force: true });
}
