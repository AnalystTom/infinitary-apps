import { STUB_OPEN_ISSUE } from "../githubStub";
import type { Scenario } from "../mockProvider";
import { calledTool, sinceLastUser } from "../providerRequest";

/**
 * A rule's standing answers to offers to start work (INF-7712's approved plan,
 * part 3; docs/automation.md, "Standing answers to offers to start work"): the
 * rule's run files an unsafe data reader on meterlab, which proposes one
 * reproduce step and one plan for the stand-in's open issue.
 */

/** The rule's prompt; the first mate's scheduled turn carries it. */
export const STANDING_ROUND = {
  prompt: "Read meterlab's waiting issues and propose work for each",
  title: "Read meterlab's waiting issues",
  goal: `Read https://github.com/octo/meterlab/issues/${STUB_OPEN_ISSUE} and propose the work it needs.`,
} as const;

export const STANDING_REPRODUCE = {
  title: "Reproduce the meter's stuck reading",
  goal: "The meter's reading updates within a minute after the meter wakes from sleep.",
  why: "The issue's reporter sees the same reading for an hour after the meter wakes.",
  issue: STUB_OPEN_ISSUE,
  start_as: "reproduce",
} as const;

export const STANDING_PLAN = {
  title: "Plan a wake-up check for the meter",
  goal: "The meter checks its reading once it wakes, before it shows one.",
  why: "The issue's reporter asks for the meter to notice a stale reading itself.",
  issue: STUB_OPEN_ISSUE,
  start_as: "plan",
} as const;

/** The first mate's scheduled turn files the round's reader on meterlab. */
export const standingRoundFirstmate: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream }) => {
    if (!isFirstmate || !wantsStream) return undefined;
    const { user, results } = sinceLastUser(body);
    if (!user.includes(STANDING_ROUND.prompt)) return undefined;
    if (results.length) return { text: "Filed the round's reader." };
    return {
      calls: [
        {
          name: "create_task",
          args: {
            title: STANDING_ROUND.title,
            goal: STANDING_ROUND.goal,
            user_words: STANDING_ROUND.prompt,
            repo_id: "repo-meterlab",
            blocked_by: [],
            start_policy: "when-ready",
            side_effect: true,
            unsafe_data_reader: true,
            constraints: [{ kind: "read-only" }],
          },
        },
      ],
    };
  };

/** The round's reader proposes the reproduce step, then the plan, then reports. */
export const standingRoundReader: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream }) => {
    if (isFirstmate || !wantsStream || !body.includes(STANDING_ROUND.goal)) return undefined;
    const { user, results, tail } = sinceLastUser(body);
    if (calledTool(tail, "report")) return { text: "Done." };
    if (!user.includes(STANDING_ROUND.goal)) return undefined;
    const row = [STANDING_REPRODUCE, STANDING_PLAN][results.length];
    if (row) return { calls: [{ name: "file_followup", args: row }] };
    return {
      calls: [
        {
          name: "report",
          args: { text: results.join("\n---\n"), summary: "Proposed two steps." },
        },
      ],
    };
  };
