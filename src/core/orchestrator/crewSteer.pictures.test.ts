/**
 * The pictures a first mate steer carries past one turn's riding count
 * (`CrewSteer.carryPictures`, `CrewBrief.steerPictures`; the approved plan
 * for handing a set of pictures to a running task, part 3): the steer's
 * checks run before anything is copied, a computer that cannot take
 * hand-over files refuses it, and a task not yet placed for its start
 * leaves them to its brief. Each case drives `CrewSteer`'s public doors over
 * real kept PNG copies and reads the stand-in computer's copies and the lane.
 */

import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
  workComputer,
} from "../../../tests/helpers/crewHarness";
import { solidPng } from "../../../tests/helpers/images";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { attachmentPath, keepImages } from "../attachments";
import { crewmateTempDir } from "../paths";
import { PI_CONTROL_PROFILE } from "../pi/controlProfile";
import { HANDOVER_IN_DIR_NAME } from "../tasks/handoverFiles";
import { seedTask } from "../tasks/seedTask";

fakeCrewTimersEachTest();

const MINI = "mini-device";

/** Where a task on this computer finds the files handed to it. */
const handoverIn = (h: { paths: Parameters<typeof crewmateTempDir>[0] }, taskId: string) =>
  join(crewmateTempDir(h.paths, taskId), HANDOVER_IN_DIR_NAME);

/** Six different pictures kept as one message's copies: two past the riding count. */
function sixPictures() {
  return keepImages(
    randomUUID(),
    Array.from({ length: 6 }, (_, n) => solidPng(40 * n, 200 - 30 * n, 120)),
  );
}

/** A crewmate in its first turn, placed on a computer that runs work answering `fields`. */
async function placed(fields: Parameters<typeof workComputer>[2]) {
  const crewmate = fakeCrewmate();
  const h = setup(crewmate, { machines: workComputer(MINI, "Studio Mac mini", fields) });
  const { taskId } = await h.supervisor.intake.commission({
    title: "Fix the settings dialog",
    intent: intentOf("fix the settings dialog in the pictures"),
  });
  await tick();
  h.tasks.placement.setDevice(taskId, MINI);
  return { ...h, crewmate, taskId };
}

describe("a first mate steer's pictures past the riding count", () => {
  it("copies nothing for a steer its checks refuse", async () => {
    const sourceFile = vi.fn(
      async (_device: string, _task: string, file: string) => `/mini/${file}`,
    );
    const h = await placed({ sourceFile, takesHandover: () => true });
    const carry = sixPictures();
    seedTask(h.tasks, { id: "t-other", title: "Fix the nav", status: "idle" });
    const foreign = h.inbox.requestResponse("t-other", "Is the nav fixed?");
    const lane = h.inbox.allFor(h.taskId).length;

    await expect(
      h.supervisor.steer.steerCrewmate(h.taskId, "compare these", "firstmate", {
        response: { mode: "guidance-only", cancel: [foreign.request.id] },
        carry,
      }),
    ).rejects.toThrow("does not belong to this task. Nothing was sent.");
    await expect(
      h.supervisor.steer.steerAfterFiles("t-none", h.taskId, "compare these", {
        response: { mode: "guidance-only" },
        carry,
      }),
    ).rejects.toThrow("There is no task t-none to hand files from.");

    expect(sourceFile).not.toHaveBeenCalled();
    expect(h.inbox.allFor(h.taskId)).toHaveLength(lane);
  });

  it("is refused, with nothing sent, by a computer that cannot take hand-over files", async () => {
    const sourceFile = vi.fn(
      async (_device: string, _task: string, file: string) => `/mini/${file}`,
    );
    const h = await placed({ sourceFile, takesHandover: () => false });
    const lane = h.inbox.allFor(h.taskId).length;

    await expect(
      h.supervisor.steer.steerCrewmate(h.taskId, "compare these", "firstmate", {
        response: { mode: "guidance-only" },
        carry: sixPictures(),
      }),
    ).rejects.toThrow("Update Infinitary on the work computer before it can receive");

    expect(sourceFile).not.toHaveBeenCalled();
    expect(h.inbox.allFor(h.taskId)).toHaveLength(lane);
    expect(h.crewmate.steer).not.toHaveBeenCalled();
  });

  it("copies them to the computer the task runs on and names each there", async () => {
    const sourceFile = vi.fn(
      async (_device: string, task: string, file: string) => `/mini/crewmates/${task}/${file}`,
    );
    const h = await placed({ sourceFile, takesHandover: () => true });
    const carry = sixPictures();

    await h.supervisor.steer.steerCrewmate(h.taskId, "compare these", "firstmate", {
      response: { mode: "guidance-only" },
      carry,
    });

    // The last two, in order, each to this task on that computer, from its kept copy.
    expect(sourceFile.mock.calls.map(([device, task]) => [device, task])).toEqual([
      [MINI, h.taskId],
      [MINI, h.taskId],
    ]);
    const steered = h.crewmate.steer.mock.calls[0];
    expect(steered?.[1]).toHaveLength(4);
    for (const call of sourceFile.mock.calls)
      expect(steered?.[0]).toContain(`/mini/crewmates/${h.taskId}/${call[2]}`);
  });

  it("leaves them to the brief of a task not yet placed, which delivers every one on the computer it starts on", async () => {
    const crewmate = fakeCrewmate();
    // The Mac mini's hand-over folder, where its source-file order copies each file.
    const mini = scratchDir("infinitary-mini-handover-");
    const sourceFile = vi.fn(async (_device: string, _task: string, file: string, from: string) => {
      copyFileSync(from, join(mini, file));
      return join(mini, file);
    });
    const work = scratchDir("infinitary-mini-work-");
    const h = setup(crewmate, {
      machines: workComputer(MINI, "Studio Mac mini", {
        sourceFile,
        takesHandover: () => true,
        takesRepoless: () => true,
        signInWait: () => undefined,
        signInsOf: async () => undefined,
        cutOffOf: () => undefined,
        servingAccount: () => undefined,
        folders: () => ({
          work,
          sessions: join(work, "sessions"),
          evidence: join(work, "evidence"),
          temp: join(work, "temp"),
        }),
        prepare: async () => ({ cwd: work }),
        factories: () => ({
          pi: { backend: "pi", controlProfile: PI_CONTROL_PROFILE, open: async () => crewmate },
        }),
        install: async () => ({ outcome: "skipped" }),
      }),
    });
    // Its first start fails, so it waits, on no computer, for the next one.
    vi.mocked(h.sessions.open).mockRejectedValueOnce(new Error("Claude is not signed in here."));
    const { taskId, started } = await h.supervisor.intake.commission({
      title: "Fix the settings dialog",
      intent: intentOf("fix the settings dialog in the pictures"),
    });
    await started;
    expect(h.tasks.get(taskId)).toMatchObject({ status: "open", startPolicy: "on-request" });
    const carry = sixPictures();
    // The steer's message is attached to the task before the steer, as the tool does.
    h.tasks.capture.openAsk({ id: "ask-dialog", text: "compare these", attachments: carry });
    h.tasks.capture.attachAsk("ask-dialog", taskId, "tool:steer_crewmate");

    expect(
      await h.supervisor.steer.steerCrewmate(taskId, "compare these", "firstmate", {
        response: { mode: "guidance-only" },
        carry,
      }),
    ).toBe("recorded-queued");
    // No computer is chosen yet, so nothing is copied anywhere.
    expect(sourceFile).not.toHaveBeenCalled();
    expect(existsSync(handoverIn(h, taskId))).toBe(false);
    // The queued steer keeps its words and riding copies for the start.
    const [queued] = h.inbox.pending(taskId);
    expect(queued?.facts).toMatchObject({
      kind: "attachments-kept",
      attachments: carry.slice(0, 4),
    });
    expect(JSON.stringify(queued?.facts)).toContain(
      "2 more are named by path in your brief's pictures section",
    );

    // Its next start places it on the Mac mini.
    h.tasks.placement.setDevice(taskId, MINI);
    await h.supervisor.starts.startQueuedNow(taskId);
    await vi.waitFor(() => expect(crewmate.promptCalls).not.toHaveLength(0));
    const brief = crewmate.promptCalls[0] ?? "";
    const named = [...brief.matchAll(/^- .+: (\/.+)$/gm)].map((line) => line[1] ?? "");
    expect(named).toHaveLength(6);
    for (const path of named) expect(path.startsWith(mini)).toBe(true);
    expect(
      sourceFile.mock.calls.every(([device, task]) => device === MINI && task === taskId),
    ).toBe(true);
    expect(existsSync(handoverIn(h, taskId))).toBe(false);
    expect(named.map((path) => readFileSync(path).toString("base64"))).toEqual(
      carry.map((ref) => readFileSync(attachmentPath(ref)).toString("base64")),
    );
    // The queued steer reaches it there once its brief's turn ends, pointing at those copies.
    crewmate.emit({ type: "turn_end", taskId });
    crewmate.finishPrompt();
    await vi.waitFor(() =>
      expect(
        [...crewmate.promptCalls, ...crewmate.steer.mock.calls.map(([text]) => text)].join("\n"),
      ).toContain("compare these\n\nPictures: the captain's messages behind this guidance carry 6"),
    );
  });
});
