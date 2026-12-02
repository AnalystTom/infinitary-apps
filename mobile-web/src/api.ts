export type CardRow = { id: string; kind: string; title: string; from: string };
export type CardQuestion = { name: string; kind: string; options: string };
export type CardAction = { id: string; label: string; recommended: boolean };
export type CardDetail = {
  id: string;
  kind: string;
  title: string;
  from: string;
  closed?: string;
  body: string;
  actions: CardAction[];
  questions: CardQuestion[];
  version?: string;
};
export type ThreadLine = { who: string; at: string; text: string };
export type TaskRow = { key: string; title: string; lane: string; activity: string };
export type TaskDetail = {
  key: string;
  title: string;
  status: string;
  lane: string;
  activity: string;
  goal: string;
  outcome?: string;
  blocked_by: string[];
};
export type CrewLine = { at: string; kind: string; text: string };
export type ActivityLine = { when: string; kind: string; text: string; task: string };
export type CardRef = { id: string; title: string; presentation?: string; taskKey?: string };
export type Round =
  | { id: string; at: number; kind: "message"; you: string; reply?: { text: string; words?: string } }
  | {
      id: string;
      at: number;
      kind: "reply";
      card: CardRef;
      you: string;
      answer?: { who: string; text: string };
      reply?: { text: string; words?: string };
    }
  | { id: string; at: number; kind: "choice"; card: CardRef; label: string };
export type Conversation = { rounds: Round[]; more: boolean; busy: boolean };
export type Answers = Record<string, string[]>;
export type TaskButton = "start" | "stop" | "continue" | "drop" | "queue" | "unqueue" | "interrupt";

export class ApiError extends Error {
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const failure = data as { error?: string; code?: string };
    throw new ApiError(failure.error ?? `bigmachine1 answered ${response.status}`, failure.code ?? "UNAVAILABLE");
  }
  return data as T;
}

const id = encodeURIComponent;

export const api = {
  cards: () => request<{ cards: CardRow[] }>("/api/cards").then((data) => data.cards),
  card: (cardId: string) => request<CardDetail>(`/api/cards/${id(cardId)}`),
  thread: (cardId: string) =>
    request<{ replies: ThreadLine[] }>(`/api/cards/${id(cardId)}/thread`).then((data) => data.replies),
  act: (cardId: string, action: string, version: string | undefined, answers: Answers) =>
    request(`/api/cards/${id(cardId)}/act`, { action, version, answers }),
  reply: (cardId: string, text: string) => request(`/api/cards/${id(cardId)}/reply`, { text }),
  close: (cardId: string) => request(`/api/cards/${id(cardId)}/close`, {}),
  tasks: () => request<{ tasks: TaskRow[] }>("/api/tasks").then((data) => data.tasks),
  task: (key: string) => request<TaskDetail>(`/api/tasks/${id(key)}`),
  crewmate: (key: string) =>
    request<{ lines: CrewLine[]; count: string }>(`/api/tasks/${id(key)}/crewmate`).then((data) => data.lines),
  pressTask: (key: string, button: TaskButton) => request(`/api/tasks/${id(key)}/${button}`, {}),
  steer: (key: string, text: string) => request(`/api/tasks/${id(key)}/steer`, { text }),
  activity: () => request<{ activity: ActivityLine[] }>("/api/activity").then((data) => data.activity),
  conversation: () => request<Conversation>("/api/conversation"),
  say: (text: string, context: { card?: string; task?: string } = {}) => request("/api/say", { text, ...context }),
};
