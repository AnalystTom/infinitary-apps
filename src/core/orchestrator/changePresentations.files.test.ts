import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ChangePresentationDraft } from "@shared/changePresentation";
import { RISK_DIMENSIONS, type RiskDeclaration } from "@shared/risk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { Forge, ForgeChange } from "../forge";
import { retakeStoryFiles } from "../pi/cardFiles";
import { stageChangePresentation } from "../pi/changePresentation";
import { openDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { ChangePresentations } from "./changePresentations";

/**
 * INF-7850's merge-card-files part, as the captain approved it with "Also
 * files made from it, such as a render": a merge card carries the change's
 * own files as Save rows from its saved story - files in the change taken
 * from the version on offer, taken again at each push, files made from it
 * marked with their version, and none uploaded where the project lives.
 */

const TASK = "ab12cd34";
const BRANCH = `fm/task-${TASK}`;
const risk = Object.fromEntries(
  RISK_DIMENSIONS.map((dimension) => [
    dimension,
    { level: "low", why: `The ${dimension} assessment for this fixture.` },
  ]),
) as RiskDeclaration;
const closes: (() => void)[] = [];
afterEach(() => {
  for (const close of closes.splice(0)) close();
});

const GUIDE = "# Reading the meter\n\nThe meter reads once a minute, on the minute.\n";
const CHART = "minute,reading\n09:00,412\n09:01,413\n";
const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

async function arrange() {
  const root = scratchDir("infinitary-story-files-");
  const cards = join(root, "cards");
  const home = join(root, "home-cards");
  const worktree = join(root, "work");
  const evidence = join(root, "evidence");
  for (const dir of [cards, home, worktree, evidence]) mkdirSync(dir);
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", worktree, ...args], { stdio: "pipe" })
      .toString()
      .trim();
  const commit = (message: string) => {
    git("add", "-A");
    git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "--initial-branch=main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@localhost");
  mkdirSync(join(worktree, "docs"));
  writeFileSync(join(worktree, "docs", "unchanged.md"), "Left as it was.\n");
  writeFileSync(join(worktree, "meter.txt"), "reads late\n");
  const base = commit("chore: seed the meter");
  writeFileSync(join(worktree, "meter.txt"), "reads on time\n");
  writeFileSync(join(worktree, "docs", "meter-guide.md"), GUIDE);
  writeFileSync(join(worktree, "docs", "calibration.md"), "Calibrate yearly.\n");
  mkdirSync(join(worktree, "docs", "notes"));
  writeFileSync(join(worktree, "docs", "notes", "one.md"), "A note.\n");
  symlinkSync("meter-guide.md", join(worktree, "docs", "guide-link.md"));
  writeFileSync(
    join(worktree, "docs", "panel.png"),
    "version https://git-lfs.github.com/spec/v1\noid sha256:4d7a214614ab2935c943f9e0ff69d22eadbb8f32b1258daaa5e2ca24d17e2393\nsize 12345\n",
  );
  const head = commit("fix: the meter reads on time");
  writeFileSync(join(evidence, "meter-chart.csv"), CHART);

  const db = openDatabase(join(root, "data"));
  closes.push(() => db.close());
  const tasks = new TaskService({ db, strict: true });
  seedTask(tasks, {
    id: TASK,
    title: "Fix the meter",
    prompt: "Make the meter read on time",
    branch: BRANCH,
    worktreeDir: worktree,
    repoDir: worktree,
    status: "idle",
  });
  let current = head;
  let change: ForgeChange | null = null;
  const upload = vi.fn(async () => ({
    url: "https://github.com/user-attachments/assets/846dced7-16ad-44c0-b6f5-000000000001",
  }));
  const bodies: string[] = [];
  const forge: Forge = {
    kind: "github",
    host: "github.com",
    place: "GitHub",
    hasChecks: true,
    attachments: {
      destination: async () => ({
        host: "github.com",
        projectId: 1,
        fullName: "octo/meterlab",
        visibility: "public" as const,
      }),
      upload,
    },
    branchHead: async () => current,
    changeFor: async () => (change ? { ...change, headSha: current } : null),
    openChange: async (input) => {
      change = {
        ...input,
        headSha: current,
        number: 1,
        url: "https://github.com/octo/meterlab/pull/1",
      };
      if (input.body) bodies.push(input.body);
      return { ...change };
    },
    updateChangeBody: async (_change, body) => {
      bodies.push(body);
    },
    checks: async () => ({ overall: "green", items: [] }),
    defaultBranch: async () => "main",
    listProjects: async () => [],
    close: async () => {},
    putIn: async () => undefined,
    label: () => "#1",
    url: (value) => value.url,
  };
  const draft: ChangePresentationDraft = {
    title: "fix: the meter reads on time",
    base,
    head,
    publishable: true,
    why: ["The meter reading lagged by a minute."],
    whatChanged: ["The meter reads on time, and its guide says how."],
    before: ["The meter reading lagged by a minute."],
    after: ["The meter reads on the minute."],
    views: [],
    noPicture: "The meter is read from a file; nothing on screen changed.",
    checked: [{ check: "Meter reading", result: "Read at 09:00 and 09:01 on the minute." }],
    verification: ["Read the meter twice."],
    risk,
    requiredActions: [],
    unfinished: [],
  };
  const service = new ChangePresentations({
    tasks,
    mediaDir: () => cards,
    head: async () => current,
    retakeFiles: (taskId, files, toHead) =>
      retakeStoryFiles(files, toHead, async () => worktree, { dir: home, taskId }),
  });
  const pictureRoot = { taskId: TASK, worktree, dir: cards, evidenceDir: evidence };
  const fileRoot = { taskId: TASK, worktree, dir: cards, protectedPlaces: [] };
  const stage = (files: ChangePresentationDraft["files"], at = draft) =>
    stageChangePresentation({ ...at, files }, pictureRoot, undefined, fileRoot);
  return {
    base,
    head,
    worktree,
    evidence,
    draft,
    forge,
    service,
    tasks,
    stage,
    upload,
    bodies,
    commit,
    moveTo: (next: string) => {
      current = next;
    },
    change: () => change,
  };
}

describe("a merge card's files from its saved story", () => {
  it("offers a file in the change from the story's version and a made file, and uploads neither", async () => {
    const at = await arrange();
    // The working copy holds other bytes than the version on offer.
    writeFileSync(join(at.worktree, "docs", "meter-guide.md"), "an unsaved edit\n");
    const staged = await at.stage([
      { path: "docs/meter-guide.md" },
      { path: join(at.evidence, "meter-chart.csv"), madeFrom: at.head },
    ]);
    await at.service.prepare(TASK, staged, at.forge);
    await at.service.publish(TASK, 1, at.forge, BRANCH, at.draft.title, "pending");
    const card = await at.service.completion(TASK, 1, at.head);

    expect(card.files?.map(({ name, origin, sha256 }) => ({ name, origin, sha256 }))).toEqual([
      { name: "meter-guide.md", origin: "change", sha256: sha256(GUIDE) },
      { name: "meter-chart.csv", origin: "made", sha256: sha256(CHART) },
    ]);
    // The kept copy holds the committed bytes, never the working copy's.
    expect(readFileSync(card.files?.[0]?.path ?? "", "utf8")).toBe(GUIDE);
    expect(readFileSync(card.files?.[1]?.path ?? "", "utf8")).toBe(CHART);
    // Nothing is uploaded where the project lives, and its description names no file.
    expect(at.upload).not.toHaveBeenCalled();
    expect(at.bodies.length).toBeGreaterThan(0);
    for (const body of at.bodies) {
      expect(body).not.toContain("meter-guide.md");
      expect(body).not.toContain("meter-chart.csv");
      expect(body).not.toContain("once a minute");
    }
  });

  it("refuses a file the version on offer does not hold as a changed file of its own", async () => {
    const at = await arrange();
    const refused = (path: string, madeFrom?: string) =>
      at.stage([{ path, ...(madeFrom ? { madeFrom } : {}) }]).then(
        () => "kept",
        (caught: Error) => caught.message,
      );
    expect(await refused("docs/unchanged.md")).toBe(
      "Story refused: the change does not touch docs/unchanged.md; name a file the change adds or edits, or a file made from it with madeFrom.",
    );
    expect(await refused("docs/missing.md")).toBe(
      `Story refused: docs/missing.md is not a file in the version ${at.head}.`,
    );
    expect(await refused("docs/notes")).toBe(
      "Story refused: docs/notes is not a file; put files on a merge card, never a folder.",
    );
    expect(await refused("docs/guide-link.md")).toBe(
      "Story refused: docs/guide-link.md is a link; name the file it points to.",
    );
    expect(await refused("docs/panel.png")).toBe(
      "Story refused: docs/panel.png is a Git LFS pointer, not the file; put the file itself on the card with madeFrom.",
    );
    expect(await refused("../meter.txt")).toMatch(
      /^Story refused: \.\.\/meter\.txt is not a project path/,
    );
    const unknown = "0123456789abcdef0123456789abcdef01234567";
    expect(await refused(join(at.evidence, "meter-chart.csv"), unknown)).toBe(
      `Story refused: madeFrom ${unknown} for ${join(at.evidence, "meter-chart.csv")} is not a commit in this project; give the full id of the version it was made from.`,
    );
  });

  it("takes a file in the change again at a pushed version and marks a made file as from an earlier version", async () => {
    const at = await arrange();
    const staged = await at.stage([
      { path: "docs/meter-guide.md" },
      { path: "docs/calibration.md" },
      { path: join(at.evidence, "meter-chart.csv"), madeFrom: at.head },
    ]);
    await at.service.prepare(TASK, staged, at.forge);
    await at.service.publish(TASK, 1, at.forge, BRANCH, at.draft.title, "pending");
    // A later commit edits the guide and removes the calibration notes, then is pushed.
    const edited = `${GUIDE}Readings before 09:00 are a minute late.\n`;
    writeFileSync(join(at.worktree, "docs", "meter-guide.md"), edited);
    execFileSync("git", ["-C", at.worktree, "rm", "-q", "docs/calibration.md"]);
    const pushed = at.commit("docs: say when readings were late");
    at.moveTo(pushed);

    const shown = await at.service.atPushedVersion(
      TASK,
      1,
      { ...(at.change() as ForgeChange), headSha: pushed },
      at.forge,
    );
    expect(shown).toBe(2);
    const card = await at.service.completion(TASK, shown, pushed);
    expect(card.files?.map(({ name, origin, sha256 }) => ({ name, origin, sha256 }))).toEqual([
      { name: "meter-guide.md", origin: "change", sha256: sha256(edited) },
      { name: "meter-chart.csv", origin: "earlier", sha256: sha256(CHART) },
    ]);
    expect(readFileSync(card.files?.[0]?.path ?? "", "utf8")).toBe(edited);
    expect(at.upload).not.toHaveBeenCalled();
  });
});
