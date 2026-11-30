import type { ServedWakeOrigin } from "@shared/servedFrame";
import { describe, expect, it, vi } from "vitest";
import { fakeClockEachTest, setup, tick, toolsOf } from "../../../tests/helpers/firstmateHarness";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import type { TypedWake } from "./wakes";

// This file is not about the utility-QoS clamp, so what the product spawns
// runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeClockEachTest();

const RULE = { id: "r-intake", name: "Outside intake" };
const LATER = () => new Date(Date.now() + 3_600_000).toISOString();

/**
 * INF-7712 part 1, the plan the captain approved: "A task an automation
 * leads to raises no outcome card and never waits for your Done." On Nov 29
 * intake's send and thank-you tasks, filed in later turns from a round's
 * report, each ended on an FYI card. Driven through the real agent over a
 * scripted session, the real TaskService and SQLite: work the first mate
 * files while answering an automation, or a report or notice of a task one
 * leads to, is the crew's own unless it says otherwise.
 */
describe("work an automation leads to is the crew's own", () => {
  it("marks work filed in an automation's turn, unless the first mate keeps it the captain's", async () => {
    const { agent, session, specs, tasks } = setup();
    agent.notifyOp(
      { facts: { kind: "scheduled", prompt: "run outside intake", catchUp: false, rule: RULE } },
      "scheduled",
    );
    await tick();
    const tools = toolsOf(specs);
    await tools.get("create_task")?.execute("file", {
      title: "Send the round's replies",
      goal: "Every picked reply is posted.",
      user_words: "run outside intake",
    });
    await tools.get("spawn_crewmate")?.execute("start", {
      title: "Read today's reports",
      goal: "Every new report is sorted.",
      user_words: "run outside intake",
      at_time: LATER(),
    });
    await tools.get("spawn_crewmate")?.execute("answer", {
      title: "Write the morning briefing",
      goal: "The captain reads one briefing.",
      user_words: "run outside intake",
      at_time: LATER(),
      shape: { internal_step: false },
    });
    const byTitle = (title: string) => tasks.list().find((task) => task.title === title);
    for (const title of ["Send the round's replies", "Read today's reports"]) {
      expect(byTitle(title)?.shape?.internal_step).toBe(true);
      expect(tasks.capture.automationLead(byTitle(title)?.id ?? "")).toMatchObject({
        ruleId: RULE.id,
      });
    }
    expect(byTitle("Write the morning briefing")?.shape?.internal_step).toBeUndefined();
    session.emitTurnEnd("Filed the round's work.");
    session.resolveNextPrompt();
    await tick();
  });

  it("leaves work the captain's own message files theirs", async () => {
    const { agent, session, specs, tasks } = setup();
    await agent.converse("file a task to send the round's replies");
    await toolsOf(specs).get("create_task")?.execute("file", {
      title: "Send the round's replies",
      goal: "Every picked reply is posted.",
      user_words: "file a task to send the round's replies",
    });
    const filed = tasks.list().find((task) => task.title === "Send the round's replies");
    expect(filed?.shape?.internal_step).toBeUndefined();
    expect(tasks.capture.automationLead(filed?.id ?? "")).toBeUndefined();
    session.emitTurnEnd("Filed.");
    session.resolveNextPrompt();
    await tick();
  });

  it("marks work filed from an automation task's report or notice, never from words it passed on", async () => {
    const { agent, session, specs, tasks, db } = setup({
      seedTasks: [{ id: "round", title: "Outside intake round", status: "idle" }],
    });
    tasks.capture.saveOrigin("round", { kind: "automation", ruleId: RULE.id, name: RULE.name });
    const inbox = new InboxStore(db);
    const report = (captainWords?: { text: string; at: number }) =>
      ({
        facts: {
          kind: "report",
          task: { id: "round", title: "Outside intake round" },
          crewmate: "crewmate",
          excerpt: "Two replies are drafted.",
          filed: [],
          cards: [],
          ...(captainWords ? { captainWords } : {}),
        },
      }) as unknown as TypedWake;
    const fileIn = async (wake: TypedWake, origin: ServedWakeOrigin, title: string) => {
      inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin, "round");
      agent.pokeInbox();
      await tick();
      await toolsOf(specs).get("create_task")?.execute(title, {
        title,
        goal: "It is done.",
        user_words: title,
      });
      session.emitTurnEnd("Filed.");
      session.resolveNextPrompt();
      await tick();
      return tasks.list().find((task) => task.title === title);
    };

    const fromReport = await fileIn(report(), "crewmate-report", "Send the drafted replies");
    expect(fromReport?.shape?.internal_step).toBe(true);

    const notice = {
      facts: {
        kind: "idle-stall",
        task: { id: "round", title: "Outside intake round" },
        crewmate: "crewmate",
        key: tasks.get("round")?.key,
        idleMs: 2_700_000,
        thread: false,
        nudged: true,
        wakes: 1,
      },
    } as unknown as TypedWake;
    const fromNotice = await fileIn(notice, "agent", "Finish the stalled round");
    expect(fromNotice?.shape?.internal_step).toBe(true);
    expect(tasks.capture.automationLead(fromNotice?.id ?? "")).toMatchObject({ ruleId: RULE.id });

    const words = { text: "please also thank the reporter", at: Date.now() };
    const fromWords = await fileIn(report(words), "crewmate-report", "Thank the reporter");
    expect(fromWords?.shape?.internal_step).toBeUndefined();
  });
});
