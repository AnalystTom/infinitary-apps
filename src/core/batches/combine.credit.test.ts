import type { BatchChange } from "@shared/batches";
import { describe, expect, it, vi } from "vitest";
import { AT, type Host, host, PARSER, run, write } from "../../../tests/helpers/combineHost";
import { combine, missingCredit } from "./combine";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts.md): real git against a bare host, as combine.test.ts.
vi.setConfig({ testTimeout: 10_000 });

// Intent: INF-7343's approved plan, part 1 and part 3, both ticked for Careful review by the
// captain: the batch's commit names the change's first author with a Co-authored-by line for
// every other author of its own commits, and after the merge the app checks the landed commit
// still names them.

const ALICE = { name: "Alice Moreno", email: "alice@meter.dev" };
const BOB = { name: "Bob Okafor", email: "bob@meter.dev" };
const CAROL = { name: "Carol Nguyen", email: "carol@lab.io" };
const DAN = { name: "Dan Weiss", email: "dan@meter.dev" };
const EVE = { name: "Eve Laurent", email: "eve@meter.dev" };

type Person = { name: string; email: string };

/** One commit in the working copy under `person`, writing `files`. */
function commitAs(at: Host, person: Person, message: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) write(at.work, path, text);
  run(at.work, "add", "-A");
  run(
    at.work,
    "-c",
    `user.name=${person.name}`,
    "-c",
    `user.email=${person.email}`,
    "commit",
    "--allow-empty",
    "-m",
    message,
  );
}

/** Push the working copy's branch and answer it as an approved change. */
function approved(at: Host, taskId: string, fields: Partial<BatchChange> = {}): BatchChange {
  const branch = `fm/${taskId}`;
  run(at.work, "push", "--quiet", "--force", "origin", `HEAD:refs/heads/${branch}`);
  return {
    taskId,
    branch,
    head: run(at.work, "rev-parse", "HEAD"),
    title: PARSER.title,
    body: PARSER.body,
    at: 1_000,
    ...fields,
  };
}

/** The author and the trailers git parses from a commit's words. */
function written(at: Host, commit: string) {
  const message = run(at.home, "log", "-1", "--format=%B", commit);
  return {
    author: run(at.home, "log", "-1", "--format=%an <%ae>", commit),
    message,
    trailers: run(at.home, "log", "-1", "--format=%(trailers:only,unfold)", commit),
  };
}

describe("the credit on a batch's commit", () => {
  it("names the first author and credits everyone else who wrote the change's own commits", async () => {
    const at = host();
    run(at.work, "checkout", "--quiet", "-B", "fm/task-parser", "origin/main");
    commitAs(at, ALICE, "fix(parser): read the zone", { "src/parser.ts": "// zone\n" });
    commitAs(
      at,
      BOB,
      `fix(parser): keep the offset\n\nCo-authored-by: ${CAROL.name} <${CAROL.email}>\nCo-authored-by: Test Crew <crew@example.com>`,
      { "src/offset.ts": "// offset\n" },
    );
    // A crew commit under the app's own name, and the default branch merged in by a person.
    commitAs(at, { name: "Infinitary", email: "infinitary@localhost" }, "chore: crew note", {
      "src/note.ts": "// note\n",
    });
    run(at.work, "checkout", "--quiet", "main");
    commitAs(at, DAN, "docs: a line on main", { "README.md": "meter\n" });
    run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");
    run(at.work, "checkout", "--quiet", "fm/task-parser");
    run(
      at.work,
      "-c",
      `user.name=${EVE.name}`,
      "-c",
      `user.email=${EVE.email}`,
      "merge",
      "--quiet",
      "--no-edit",
      "main",
    );
    commitAs(at, BOB, "fix(parser): one more case", { "src/parser.ts": "// zone, twice\n" });
    const parser = approved(at, "task-parser");

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [parser],
      at: AT,
    });

    const member = result.members[0];
    expect(member?.credit).toEqual({ author: ALICE, coAuthors: [BOB, CAROL] });
    const commit = written(at, result.head);
    expect(commit.author).toBe("Alice Moreno <alice@meter.dev>");
    // The credit is the last paragraph, after the breaking-change footer, so git reads it.
    expect(commit.message).toBe(
      [
        PARSER.title,
        "",
        "- Dates with a time zone are read as written.",
        "",
        "BREAKING CHANGE: a date without a zone is read as UTC.",
        "",
        "Co-authored-by: Bob Okafor <bob@meter.dev>",
        "Co-authored-by: Carol Nguyen <carol@lab.io>",
      ].join("\n"),
    );
    expect(commit.trailers).toBe(
      "Co-authored-by: Bob Okafor <bob@meter.dev>\nCo-authored-by: Carol Nguyen <carol@lab.io>",
    );
  });

  it("keeps the head's author and credits nobody when no commit has anyone to credit", async () => {
    const at = host();
    run(at.work, "checkout", "--quiet", "-B", "fm/task-parser", "origin/main");
    commitAs(at, { name: "Infinitary", email: "infinitary@localhost" }, "fix: crew", {
      "src/parser.ts": "// crew\n",
    });
    commitAs(at, { name: "Sam", email: "sam@Studio-iMac.local" }, "fix: guessed", {
      "src/parser.ts": "// guessed\n",
    });
    const parser = approved(at, "task-parser", { body: "- Dates read." });

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [parser],
      at: AT,
    });

    expect(result.members[0]?.credit).toBeUndefined();
    const commit = written(at, result.head);
    expect(commit.author).toBe("Sam <sam@Studio-iMac.local>");
    expect(commit.message).toBe(`${PARSER.title}\n\n- Dates read.`);
  });

  it("credits only a change's own commits, never those of the change it builds on or ones already on the default branch", async () => {
    const at = host();
    run(at.work, "checkout", "--quiet", "-B", "fm/task-export", "origin/main");
    commitAs(at, DAN, "feat(export): rows", { "src/export.ts": "// rows\n" });
    const exported = approved(at, "task-export", { title: "feat(export): add a CSV export" });
    commitAs(at, BOB, "feat(export): header", { "src/header.ts": "// header\n" });
    const header = approved(at, "task-header", {
      title: "feat(export): name the columns",
      after: "task-export",
      base: exported.branch,
      at: 2_000,
    });
    // A third change stacked on the export's branch, with a commit someone already put on main.
    run(at.work, "checkout", "--quiet", "-B", "fm/task-totals", exported.head);
    commitAs(at, CAROL, "fix(report): a typo", {
      "src/report.ts": "export const rows = ['date'];\n",
    });
    const typo = run(at.work, "rev-parse", "HEAD");
    commitAs(at, EVE, "feat(report): totals", { "src/totals.ts": "// totals\n" });
    const totals = approved(at, "task-totals", {
      title: "feat(report): add totals",
      base: exported.branch,
      at: 3_000,
    });
    run(at.work, "checkout", "--quiet", "main");
    run(
      at.work,
      "-c",
      `user.name=${CAROL.name}`,
      "-c",
      `user.email=${CAROL.email}`,
      "cherry-pick",
      typo,
    );
    run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [exported, header, totals],
      at: AT,
    });

    expect(result.leftOut).toEqual([]);
    expect(result.members.map((member) => [member.taskId, member.credit])).toEqual([
      ["task-export", { author: DAN, coAuthors: [] }],
      ["task-header", { author: BOB, coAuthors: [] }],
      ["task-totals", { author: EVE, coAuthors: [] }],
    ]);
    const [, second, third] = result.members.map((member) => member.commit) as string[];
    expect(written(at, second as string).author).toBe("Bob Okafor <bob@meter.dev>");
    expect(written(at, third as string).trailers).toBe("");
  });

  it("names people as the default branch's .mailmap does, never the one checked out at home", async () => {
    const at = host();
    write(at.work, ".mailmap", "Alice Moreno <alice@meter.dev> <a.moreno@old-mail.net>\n");
    run(at.work, "add", ".mailmap");
    run(at.work, "commit", "--quiet", "-m", "chore: map old addresses");
    run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");
    run(at.work, "checkout", "--quiet", "-B", "fm/task-parser", "main");
    commitAs(at, BOB, `fix(parser): zone\n\nCo-authored-by: A <a.moreno@old-mail.net>`, {
      "src/parser.ts": "// zone\n",
    });
    commitAs(at, { name: "A. Moreno", email: "a.moreno@old-mail.net" }, "fix(parser): offset", {
      "src/parser.ts": "// offset\n",
    });
    const parser = approved(at, "task-parser");
    // The folder at home has its own .mailmap checked out, saying something else.
    write(at.home, ".mailmap", "Someone Else <else@meter.dev> <bob@meter.dev>\n");

    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [parser],
      at: AT,
    });

    expect(result.members[0]?.credit).toEqual({ author: BOB, coAuthors: [ALICE] });
  });
});

describe("the credit check after a batch merged", () => {
  it("finds nobody missing where the landed commit kept the credit, and names who a squash lost", async () => {
    const at = host();
    run(at.work, "checkout", "--quiet", "-B", "fm/task-parser", "origin/main");
    commitAs(at, ALICE, "fix(parser): zone", { "src/parser.ts": "// zone\n" });
    commitAs(at, BOB, "fix(parser): offset", { "src/offset.ts": "// offset\n" });
    const parser = approved(at, "task-parser");
    const result = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [parser],
      at: AT,
    });
    const member = result.members[0];
    if (!member) throw new Error("the change did not combine");
    // The batch's commit lands as written; another lands as a host's squash under its own words.
    run(at.home, "push", "--quiet", "origin", `${result.head}:refs/heads/main`);
    run(at.work, "fetch", "--quiet", "origin");
    run(at.work, "checkout", "--quiet", "-B", "squashed", "origin/main");
    commitAs(at, { name: "Bob Okafor", email: "41@users.noreply.github.com" }, PARSER.title, {
      "src/squash.ts": "// squash\n",
    });
    run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");
    const squash = run(at.work, "rev-parse", "HEAD");

    const lost = await missingCredit({
      repoDir: at.home,
      defaultBranch: "main",
      members: [
        { ...member, taskId: "kept" },
        { ...member, taskId: "squashed" },
      ],
      landed: new Map([
        ["kept", result.head],
        ["squashed", squash],
      ]),
    });

    // The squash was fetched to be read; the kept commit names both people.
    expect([...lost]).toEqual([["squashed", [ALICE, BOB]]]);
  });

  it("guesses nothing for a landed commit it cannot read", async () => {
    const at = host();
    const lost = await missingCredit({
      repoDir: at.home,
      defaultBranch: "main",
      members: [
        {
          taskId: "task-parser",
          branch: "fm/task-parser",
          head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
          title: PARSER.title,
          body: PARSER.body,
          at: 1_000,
          commit: "9e2a56ce9d446ed8a962b76b4d19c0a2b6b70050",
          credit: { author: ALICE, coAuthors: [BOB] },
        },
      ],
      landed: new Map([["task-parser", "0123456789abcdef0123456789abcdef01234567"]]),
    });
    expect(lost.size).toBe(0);
  });
});
