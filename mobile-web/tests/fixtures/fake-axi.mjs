#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

const statePath = process.env.FAKE_AXI_STATE;
if (!statePath) {
  process.stdout.write("error: FAKE_AXI_STATE is not set\ncode: NO_CHANNEL\n");
  process.exit(1);
}

const [command = "", ...rest] = process.argv.slice(2);
const split = rest.indexOf("--");
const flagArgs = split === -1 ? rest : rest.slice(0, split);
const positional = split === -1 ? [] : rest.slice(split + 1);

const flags = {};
for (let index = 0; index < flagArgs.length; index++) {
  const name = flagArgs[index];
  const next = flagArgs[index + 1];
  if (next === undefined || next.startsWith("--")) {
    flags[name] = true;
    continue;
  }
  flags[name] = [...(flags[name] ?? []), next];
  index++;
}

const read = () => JSON.parse(readFileSync(statePath, "utf8"));

function save(state) {
  state.version += 1;
  writeFileSync(statePath, JSON.stringify(state, null, 2));
}

function answer(data) {
  process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
  process.exit(0);
}

function refuse(message) {
  process.stdout.write(`error: ${message}\ncode: REFUSED\n`);
  process.exit(1);
}

if (existsSync(`${statePath}.down`)) {
  process.stdout.write("error: Infinitary is not running here, as this user.\ncode: NO_CHANNEL\n");
  process.exit(1);
}

if (command !== "watch") appendFileSync(`${statePath}.calls`, `${JSON.stringify({ command, flags, positional })}\n`);
const state = read();

const now = () => new Date().toISOString();
const findCard = (id) => state.cards.find((card) => card.id === id);
const findTask = (key) => state.tasks.find((task) => task.key === key);

if (command === "card") {
  const [verb, id, ...words] = positional;
  if (verb === "list") answer({ cards: state.cards.map(({ id, kind, title, from }) => ({ id, kind, title, from })) });
  const card = findCard(id);
  if (!card) refuse(`No card ${id}`);
  if (verb === "show") answer(card);
  if (verb === "thread") answer({ replies: card.thread });
  if (verb === "act") {
    const button = card.actions.find((action) => action.id === words[0]);
    if (!button) refuse(`Card ${id} has no button ${words[0]}`);
    state.cards = state.cards.filter((one) => one.id !== id);
    state.rounds.unshift({ id: `c-${state.version}`, at: Date.now(), kind: "choice", card: { id, title: card.title }, label: button.label });
    state.pressed.push({ card: id, action: button.id, version: flags["--version"]?.[0], answers: flags["--answer"] ?? [] });
    save(state);
    answer({ card: id, pressed: button.label });
  }
  if (verb === "reply") {
    card.thread.push({ who: "captain", at: now(), text: words.join(" ") });
    save(state);
    answer({ card: id, replied: "yes" });
  }
  if (verb === "close") {
    state.cards = state.cards.filter((one) => one.id !== id);
    save(state);
    answer({ card: id, closed: "yes" });
  }
}

if (command === "task") {
  const [verb, key, ...words] = positional;
  if (verb === "list") answer({ tasks: state.tasks.map(({ key, title, lane, activity }) => ({ key, title, lane, activity })) });
  const task = findTask(key);
  if (!task) refuse(`No task ${key}`);
  if (verb === "show") answer(task);
  if (verb === "crewmate") answer({ key, lines: task.crew, count: `last ${task.crew.length}` });
  if (verb === "steer") {
    task.crew.push({ at: now(), kind: "captain", text: words.join(" ") });
    save(state);
    answer({ task: key, steered: "yes" });
  }
  const lanes = { stop: "backlog", start: "working", continue: "working", drop: "done", queue: "queued", unqueue: "backlog", interrupt: task.lane };
  if (verb in lanes) {
    task.lane = lanes[verb];
    state.activity.push({ when: now(), kind: "info", text: `${verb} ${key}`, task: key });
    save(state);
    answer({ task: key, pressed: verb });
  }
}

if (command === "activity") {
  const limit = Number(flags["--limit"]?.[0] ?? 20);
  answer({ activity: state.activity.slice(0, limit) });
}

if (command === "say") {
  const text = positional.join(" ");
  if (state.sayDelayMs) await new Promise((resolve) => setTimeout(resolve, state.sayDelayMs));
  state.rounds.unshift({ id: `m-${state.version}`, at: Date.now(), kind: "message", you: text, reply: { text: `On it: ${text}` } });
  state.activity.push({ when: now(), kind: "you", text: `Captain: ${text}`, task: "" });
  save(state);
  answer({ sent: "yes", to: "your first mate" });
}

if (command === "api") {
  const [channel] = positional;
  if (channel === "inf:conversation:thread") answer({ channel, value: { rounds: state.rounds, more: false } });
  if (channel === "inf:conversation:state") answer({ channel, value: { busy: false } });
  refuse(`No channel ${channel}`);
}

if (command === "watch") {
  const after = Number(flags["--after"]?.[0] ?? -1);
  const seconds = Number(flags["--for"]?.[0] ?? 0);
  const deadline = Date.now() + Math.min(seconds, 2) * 1000;
  let current = read();
  while (after >= 0 && current.version <= after && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    current = read();
  }
  const changed = after >= 0 && current.version > after;
  answer({ cursor: String(current.version), changes: changed ? [{ channel: "inf:cards", at: now(), summary: "{}" }] : [] });
}

refuse(`Unknown command ${command}`);
