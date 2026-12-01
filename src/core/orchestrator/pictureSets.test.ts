/**
 * A whole set of pictures in one message (docs/composer.md, "Paste and
 * limits"; INF-7874's approved plan, part 1): a message takes pictures up to
 * 25 MB together, the first four ride with its words, and a crewmate gets the
 * rest as copies in its task's hand-over folder, named by path, while the
 * first mate hears how many more came. Each case drives the real supervisor or
 * first mate through its harness with real PNGs.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  fakeQueuedSteerCrewmate,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import {
  setup as setupFirstmate,
  tick as tickFirstmate,
} from "../../../tests/helpers/firstmateHarness";
import { talkChannels } from "../../shared/channels/talk";
import { keepImages } from "../attachments";
import { splitSteerPictures } from "./pictureHandover";

fakeCrewTimersEachTest();

// Two real PNGs: one transparent pixel, and one red pixel.
const CLEAR =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HJ3AAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=";
const RED =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
const nine = Array.from({ length: 9 }, (_, i) => ({
  mimeType: "image/png" as const,
  data: i % 2 === 0 ? CLEAR : RED,
  name: `screen-${i + 1}.png`,
}));
const sha = (data: string) =>
  createHash("sha256").update(Buffer.from(data, "base64")).digest("hex");

describe("a crewmate gets every picture of a nine-picture line", () => {
  it("rides four with the words and names the other five by their copies' paths", async () => {
    const crewmate = fakeCrewmate();
    const h = setup(crewmate);
    const { taskId } = await h.supervisor.intake.commission({
      title: "Redesign the settings page",
      intent: intentOf("redesign the settings page"),
    });
    await tick();
    crewmate.emit({ type: "turn_end", taskId });
    crewmate.finishPrompt();
    await tick();
    const before = crewmate.promptCalls.length;

    const sent = await h.supervisor.steer.steerFromCrewmateTab(taskId, "Match all of these", {
      images: nine,
    });
    expect(sent).toEqual({ ok: true });
    await tick();

    const prompt = crewmate.promptCalls.slice(before).join("\n");
    expect(prompt).toContain("Match all of these");
    expect(crewmate.promptImageCalls.at(-1)).toEqual(
      nine.slice(0, 4).map(({ mimeType, data }) => ({ mimeType, data })),
    );
    expect(prompt).toContain("This message carries 5 more pictures than ride with it.");
    for (const picture of nine.slice(4)) {
      const path = new RegExp(`^- ${picture.name.replace(".", "\\.")}: (.+)$`, "m").exec(
        prompt,
      )?.[1];
      expect(path, picture.name).toBeTruthy();
      expect(sha(readFileSync(path as string).toString("base64"))).toBe(sha(picture.data));
    }
    for (const picture of nine.slice(0, 4)) expect(prompt).not.toContain(`- ${picture.name}:`);
    // The record keeps every picture the line sent, in order.
    const steer = h.tasks.timeline(taskId).findLast((event) => event.kind === "steered");
    expect(((steer?.data?.pictures ?? []) as { name: string }[]).map((p) => p.name)).toEqual(
      nine.map((p) => p.name),
    );
  });
});

describe("a nine-picture line queued behind a working crewmate", () => {
  it("still names the other five once the crewmate's turn ends and the line lands", async () => {
    const crewmate = fakeQueuedSteerCrewmate();
    const h = setup(crewmate);
    const { taskId } = await h.supervisor.intake.commission({
      title: "Redesign the settings page",
      intent: intentOf("redesign the settings page"),
    });
    await tick();
    const before = crewmate.promptCalls.length;
    // The crewmate is mid-turn: its backend takes no guidance until the turn ends.
    await h.supervisor.steer.steerFromCrewmateTab(taskId, "Match all of these", { images: nine });
    await tick();
    expect(crewmate.promptCalls.slice(before).join("\n")).not.toContain("Match all of these");
    crewmate.emit({ type: "turn_end", taskId });
    crewmate.finishPrompt();
    await tick();
    const prompt = crewmate.promptCalls.slice(before).join("\n");
    expect(prompt).toContain("Match all of these");
    expect(prompt).toContain("This message carries 5 more pictures than ride with it.");
    for (const picture of nine.slice(4)) expect(prompt).toContain(`- ${picture.name}: `);
  });
});

describe("a task on a computer that cannot take the extra pictures", () => {
  it("refuses the line out loud before anything is delivered", async () => {
    const refs = keepImages("a-crewmate-steer", nine);
    const delivered: string[] = [];
    const split = splitSteerPictures(
      {
        receives: false,
        deliver: async (path) => {
          delivered.push(path);
          return path;
        },
      },
      refs,
    );
    await expect(split).rejects.toThrow(
      "Update Infinitary on the work computer before it can receive this message’s attachments. Nothing was sent.",
    );
    expect(delivered).toEqual([]);
    // Four pictures fit one request, so the same computer takes them with nothing to deliver.
    await expect(
      splitSteerPictures({ receives: false, deliver: async (path) => path }, refs.slice(0, 4)),
    ).resolves.toEqual({ riding: refs.slice(0, 4), handed: [] });
  });
});

describe("the first mate hears how many more pictures came", () => {
  it("rides four pictures and one line naming the other five", async () => {
    const h = setupFirstmate({ silent: true });
    await h.agent.converse({ text: "The total jumps on yearly, see these", images: nine });
    await tickFirstmate();
    expect(h.session.promptImages[0]).toEqual(nine.slice(0, 4));
    expect(h.session.prompts[0]).toContain(
      "[First mate: 5 more pictures came with this message than reached you. If the ask needs them, start or steer a crewmate from this message; it gets every picture. Do not ask for them again.]",
    );
    // The ask keeps all nine, which a crewmate started or steered from it gets.
    const [ask] = h.tasks.capture.listAsks();
    expect(ask?.attachments.map((ref) => ref.name)).toEqual(nine.map((p) => p.name));
  });
});

describe("a message's pictures over the budget", () => {
  it("is refused whole, naming 25 MB", () => {
    // Six pictures of 4.5 MB: each under the 5 MB a picture takes, 27 MB together.
    const large = Buffer.alloc(4.5 * 1024 * 1024).toString("base64");
    const parsed = talkChannels["inf:task:steer"].request.safeParse([
      "task-1",
      "all of these",
      { images: Array.from({ length: 6 }, () => ({ mimeType: "image/png", data: large })) },
    ]);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.message)).toContain(
      "A message takes pictures up to 25 MB together.",
    );
  });
});
