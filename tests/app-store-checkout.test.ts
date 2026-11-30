import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadYamlFile } from "./helpers/releaseWorkflows";

// INF-7401's approved plan, piece 3: the App Store step sends only a version whose listing record merged to main, from
// the commit that approved it (docs/ios.md, "App Store releases"). This runs each job's own checkout script with real git.

type Workflow = { jobs: Record<string, { steps: { name?: string; run?: string }[] }> };
const workflow = loadYamlFile(".github/workflows/app-store.yml") as Workflow;
// Fixture commits and the workflow's own checkout read no global or system git settings, so this computer's signing or
// hooks never run.
const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const scratch: string[] = [];
afterAll(() => {
  for (const folder of scratch) rmSync(folder, { recursive: true, force: true });
});

describe("the App Store step's checkout", () => {
  it.each(["prepare", "apple"])("checks out the approved record's commit in %s", (job) => {
    const checkout = workflow.jobs[job]?.steps.find(
      (each) => each.name === "Check out the commit that approved this version's listing record",
    );
    expect(checkout?.run).toBeDefined();
    const repo = mkdtempSync(join(tmpdir(), "app-store-checkout-"));
    scratch.push(repo);
    const git = (...args: string[]) =>
      execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
        cwd: repo,
        env: gitEnv,
        encoding: "utf8",
      }).trim();
    git("init", "-q", "-b", "main");
    mkdirSync(join(repo, "packaging/app-store/manifests"), { recursive: true });
    writeFileSync(join(repo, "packaging/app-store/manifests/1.0.0.json"), "{}\n");
    git("add", ".");
    git("commit", "-q", "-m", "approve 1.0.0");
    const approved = git("rev-parse", "HEAD");
    git("commit", "-q", "--allow-empty", "-m", "later work");
    const later = git("rev-parse", "HEAD");
    // GitHub runs a step's script with bash -e and pipefail.
    const run = (version: string) =>
      spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", checkout?.run ?? ""], {
        cwd: repo,
        encoding: "utf8",
        env: { ...gitEnv, APP_STORE_VERSION: version },
      });
    const missing = run("9.9.9");
    expect(missing.status).toBe(1);
    expect(missing.stdout).toContain(
      "::error::No approved listing record at packaging/app-store/manifests/9.9.9.json on main",
    );
    expect(git("rev-parse", "HEAD")).toBe(later);
    expect(run("1.0.0").status).toBe(0);
    expect(git("rev-parse", "HEAD")).toBe(approved);
  });
});
