import type { Axi } from "./axi.ts";

export type Body = Record<string, unknown>;
export type Params = readonly [string, string];

export type Route = {
  method: "GET" | "POST";
  pattern: RegExp;
  handle: (axi: Axi, params: Params, query: URLSearchParams, body: Body) => Promise<unknown>;
};

export class BadRequest extends Error {}

const ID = "([A-Za-z0-9][A-Za-z0-9_.:-]{0,127})";
const LANES = new Set(["waiting", "working", "queued", "backlog", "done"]);
const TASK_BUTTONS = new Set(["start", "stop", "continue", "drop", "queue", "unqueue", "interrupt"]);
const ANSWER_NAME = /^[A-Za-z0-9_.:-]{1,128}$/;

function textOf(body: Body, field: string, required = true): string {
  const value = body[field];
  if (value === undefined && !required) return "";
  if (typeof value !== "string" || (required && value.trim() === "") || value.length > 20_000) {
    throw new BadRequest(`${field} must be words`);
  }
  return value.trim();
}

function optionalIdOf(body: Body, field: string): string {
  const value = textOf(body, field, false);
  if (value && !new RegExp(`^${ID}$`).test(value)) throw new BadRequest(`${field} must be an id`);
  return value;
}

function answersOf(body: Body): string[] {
  const answers = body.answers ?? {};
  if (typeof answers !== "object" || answers === null || Array.isArray(answers)) {
    throw new BadRequest("answers must be an object");
  }
  return Object.entries(answers).flatMap(([name, values]) => {
    if (!ANSWER_NAME.test(name)) throw new BadRequest(`No question ${name}`);
    const list = Array.isArray(values) ? values : [values];
    return list.map((value) => {
      if (typeof value !== "string" || value.includes("\0")) throw new BadRequest(`${name} must be words`);
      return `${name}=${value}`;
    });
  });
}

function route(method: Route["method"], path: string, handle: Route["handle"]): Route {
  return { method, pattern: new RegExp(`^${path.replaceAll(":id", ID)}$`), handle };
}

export const routes: Route[] = [
  route("GET", "/api/cards", (axi) => axi({ command: "card", positional: ["list"], flags: { "--limit": "100" } })),
  route("GET", "/api/cards/:id", (axi, [id]) =>
    axi({ command: "card", positional: ["show", id], flags: { "--full": true } }),
  ),
  route("GET", "/api/cards/:id/thread", (axi, [id]) =>
    axi({ command: "card", positional: ["thread", id], flags: { "--limit": "200" } }),
  ),
  route("POST", "/api/cards/:id/act", (axi, [id], _query, body) => {
    const action = textOf(body, "action");
    const version = textOf(body, "version", false);
    if (version.startsWith("-")) throw new BadRequest("version must not start with -");
    return axi({
      command: "card",
      positional: ["act", id, action],
      flags: { "--answer": answersOf(body), ...(version ? { "--version": version } : {}) },
    });
  }),
  route("POST", "/api/cards/:id/reply", (axi, [id], _query, body) =>
    axi({ command: "card", positional: ["reply", id, textOf(body, "text")] }),
  ),
  route("POST", "/api/cards/:id/close", (axi, [id]) => axi({ command: "card", positional: ["close", id] })),
  route("GET", "/api/tasks", (axi, _params, query) => {
    const lane = query.get("lane");
    if (lane !== null && !LANES.has(lane)) throw new BadRequest(`No lane ${lane}`);
    return axi({
      command: "task",
      positional: ["list"],
      flags: { "--limit": "200", "--fields": "key,title,lane,activity", ...(lane ? { "--lane": lane } : {}) },
    });
  }),
  route("GET", "/api/tasks/:id", (axi, [key]) =>
    axi({ command: "task", positional: ["show", key], flags: { "--full": true } }),
  ),
  route("GET", "/api/tasks/:id/crewmate", (axi, [key]) =>
    axi({ command: "task", positional: ["crewmate", key], flags: { "--limit": "40" } }),
  ),
  route("POST", "/api/tasks/:id/steer", (axi, [key], _query, body) =>
    axi({ command: "task", positional: ["steer", key, textOf(body, "text")] }),
  ),
  route("POST", "/api/tasks/:id/([a-z]+)", (axi, [key, button]) => {
    if (!TASK_BUTTONS.has(button)) throw new BadRequest(`No task button ${button}`);
    return axi({ command: "task", positional: [button, key] });
  }),
  route("GET", "/api/conversation", async (axi) => {
    const [thread, state] = await Promise.all([
      axi<{ value: unknown }>({ command: "api", positional: ["inf:conversation:thread", JSON.stringify({ limit: 80 })] }),
      axi<{ value: { busy?: boolean } }>({ command: "api", positional: ["inf:conversation:state"] }),
    ]);
    return { ...(thread.value as object), busy: state.value.busy === true };
  }),
  route("GET", "/api/activity", (axi) => axi({ command: "activity", flags: { "--limit": "1000" } })),
  route("POST", "/api/say", (axi, _params, _query, body) => {
    const card = optionalIdOf(body, "card");
    const task = optionalIdOf(body, "task");
    return axi({
      command: "say",
      positional: [textOf(body, "text")],
      flags: { ...(card ? { "--card": card } : {}), ...(task ? { "--task": task } : {}) },
    });
  }),
];
