/**
 * A merge card whose task branch holds commits that were never pushed
 * (INF-7438's reproduction): a direct-pr task's card offers pull request #7
 * at version A, the captain replies under it, the crewmate commits six more
 * commits (version B) and pushes nothing, a review passes B, and the card
 * comes back. Its Merge would merge A and leave B's commits out, so the
 * click is refused with a line saying the crewmate must push, and the
 * strip calls B's review a pass at a newer version, never an earlier one.
 *
 * Real git: a project folder whose origin (named as GitHub's) is a bare
 * repository here, so the push of A is a real push and B is really
 * unpushed. The pull request host is the KeptForge stand-in.
 */

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Card, mergeEffectOf } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import { REVIEW_EARLIER_WORDS } from "@shared/vocabulary";
import { describe, expect, it, vi } from "vitest";
import {
  askedOn,
  completionBody,
  endTurn,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reviewTurn,
  SETTLE_MERGE,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { gitRepo, KeptForge } from "../../../tests/helpers/crewHarnessGit";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type ChangeDelivery, createChangeDelivery } from "./changeDelivery";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

fakeCrewTimersEachTest();

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const merges = (card: Card | undefined) =>
  (card?.actions ?? []).filter((action) => mergeEffectOf(action) !== undefined);

describe("a merge card while its task branch holds unpushed commits (INF-7438)", () => {
  it("refuses Merge until the newer commits are pushed, and calls their review a newer pass", async () => {
    const forge = new KeptForge();
    const crewmate = fakeCrewmate();
    const reviewer = fakeCrewmate();
    let delivery: ChangeDelivery | undefined;
    const service = () => {
      if (!delivery) throw new Error("check service not ready");
      return delivery;
    };
    const h = setup(crewmate, {
      realWorkspace: true,
      crewmates: [reviewer],
      checkCi: (id) => service().checks.readForOffer(id),
      mergePullRequest: (id, guard, beforeDispatch) =>
        service().merges.merge(id, guard, beforeDispatch),
      mergeReview: (id, reviewId, guard) => service().reviews.mergeReview(id, reviewId, guard),
      reviewGate: (id, reviewId) => service().reviews.reviewGate(id, reviewId),
      readPull: (id, prNumber, mergeTask, place) =>
        service().merges.pullState(id, prNumber, mergeTask, place),
      mergedStory: (id, pull) => service().merges.mergedStory(id, pull),
      openChange: (id, input) => service().publication.open(id, input),
      checkChange: (id, input) => service().checkTool.checkForCrew(id, input),
      readCheckWatch: (id) => service().checks.readWatched(id),
    });
    delivery = createChangeDelivery({
      tasks: h.tasks,
      repos: h.repos,
      forgeFor: () => forge,
      validateRange: async () => {},
    });

    const project = gitRepo("meter");
    const bare = scratchDir("infinitary-origin-");
    execFileSync("git", ["init", "--bare", "--quiet", bare]);
    const origin = "https://github.com/o/r.git";
    execFileSync("git", ["-C", project.dir, "remote", "add", "origin", origin]);
    execFileSync("git", ["-C", project.dir, "config", `url.${bare}.insteadOf`, origin]);
    execFileSync("git", ["-C", project.dir, "push", "--quiet", "origin", "main"]);
    const { repo } = await h.repos.setup({ kind: "adopt", path: project.dir, name: "meter" });
    h.repos.configure(repo.id, { delivery: "direct-pr", rigor: "quick" });

    const { taskId, started } = await h.supervisor.intake.commission({
      title: "Ship the meter",
      intent: intentOf("Ship the meter fix"),
      repoId: repo.id,
    });
    await started;
    await tick();
    const task = h.tasks.get(taskId);
    const worktree = task?.worktreeDir;
    const branch = task?.branch;
    if (!worktree || !branch) throw new Error("no working copy");
    const git = (...args: string[]) =>
      execFileSync(
        "git",
        ["-C", worktree, "-c", "user.name=Test", "-c", "user.email=test@localhost", ...args],
        { encoding: "utf8" },
      ).trim();

    // Version A, pushed; the crewmate's merge card is shown for it.
    writeFileSync(join(worktree, "meter.ts"), "export const meter = 1;\n");
    git("add", "meter.ts");
    git("commit", "--quiet", "-m", "fix: read the meter");
    git("push", "--quiet", "-u", "origin", branch);
    const A = git("rev-parse", "HEAD");
    forge.headSha = A;
    await h.specs[0]?.onCard?.({
      requiredActions: [],
      title: "Ready to merge",
      body: completionBody("<p>The PR is ready.</p><p>CI is green on the tested head.</p>"),
      actions: [{ id: "merge-pr", label: "Merge PR", default: true, effect: SETTLE_MERGE }],
    });
    crewmate.finishPrompt();
    await tick();
    const shown = h.cards().find((entry) => entry.title === "Ready to merge") as Card;
    expect(merges(shown)).toHaveLength(1);

    // The captain asks for changes; the crewmate commits six, pushes
    // nothing, answers in the thread and ends its turn.
    h.supervisor.cardActions.replyFromView(
      shown.id,
      "Please also make the night reading true.",
      undefined,
      null,
    );
    await tick();
    for (let i = 1; i <= 6; i++) {
      writeFileSync(join(worktree, `night${i}.ts`), `export const night${i} = ${i};\n`);
      git("add", `night${i}.ts`);
      git("commit", "--quiet", "-m", `fix: night reading part ${i}`);
    }
    const B = git("rev-parse", "HEAD");
    await h.specs[0]?.onReply?.({
      cardId: shown.id,
      text: "I made the night reading true in six commits.",
      answersMessage: askedOn(h.supervisor, shown.id),
    });
    await tick();
    expect(git("rev-list", "--count", `origin/${branch}..HEAD`)).toBe("6");
    await endTurn(crewmate, taskId, "Made the night reading true in six commits.");
    await tick();
    await tick();

    // A review runs on version B and passes.
    const { taskId: reviewId } = await h.supervisor.intake.commission({
      title: "Review",
      intent: intentOf("Ship the meter fix"),
      shape: { review_of: taskId },
    });
    await vi.waitFor(() => expect(h.tasks.get(reviewId)?.delivery?.headSha).toBe(B));
    await vi.waitFor(() => expect(reviewer.promptCalls.length).toBeGreaterThan(0));
    await reviewTurn(h, reviewer, 1, reviewId, "No findings.", { code: "clear" });
    await tick();
    expect(h.tasks.get(taskId)?.delivery).toMatchObject({ reviewSha: B, headSha: A });

    // The card is back without its Merge, saying the commits are not pushed,
    // and its strip calls B's pass a newer one.
    const back = h.cards().find((entry) => entry.id === shown.id);
    const body = text(back?.body ?? "");
    expect(merges(back)).toEqual([]);
    expect(body).toContain(m.mergeHeldUnpushed());
    expect(body).toContain(`Review ${m.recordReviewPassedNewer()}`);
    expect(body).not.toContain(REVIEW_EARLIER_WORDS);

    // The captain's click on the Merge the card held is refused, and nothing merges.
    expect(() => h.supervisor.cardActions.act(shown.id, "merge")).toThrow(m.mergeRefusedUnpushed());
    await tick();
    await endTurn(crewmate, taskId);
    await tick();
    await tick();
    expect(forge.merges).toEqual([]);
    expect(h.tasks.get(taskId)?.closedReason ?? null).toBeNull();
    project.dispose();
  });
});
