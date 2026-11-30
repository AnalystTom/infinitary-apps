/**
 * The App Store step's own parts, around the shared review-submission tool the App Store workflow runs
 * (.github/workflows/app-store.yml; docs/ios.md, "App Store releases"):
 *
 *   node scripts/app-store.ts config --out <file>   the tool's settings with the review contact, for one run
 *   node scripts/app-store.ts evidence              the readiness evidence the tool checks, as base64
 *
 * It holds no Apple credential and writes nothing where the project lives.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { readPhoneReleaseArchive } from "./phone-release-archive.ts";

const ROOT = resolve(import.meta.dirname, "..");
const CONFIG = join(ROOT, "packaging/app-store/app-review.config.json");
type Environment = Record<string, string | undefined>;
type Config = {
  github: { repository: string };
  env: { version: string };
  manifest: { directory: string[] };
  listing: { sourcePath: string[]; localizations: { locale: string; sourcePath: string[] }[] };
  evidence: { gateName: string; schemaVersion: number; layers: string[] };
  reviewDetails: Record<string, unknown>;
};
const readConfig = (): Config => JSON.parse(readFileSync(CONFIG, "utf8"));

/** The review contact Apple's reviewers reach: release settings, never the public project. */
export const REVIEW_CONTACT = {
  contactFirstName: "APP_STORE_REVIEW_FIRST_NAME",
  contactLastName: "APP_STORE_REVIEW_LAST_NAME",
  contactPhone: "APP_STORE_REVIEW_PHONE",
  contactEmail: "APP_STORE_REVIEW_EMAIL",
} as const;

/** The committed settings with the review contact from `env`; a first release refuses a missing field, so this does too. */
export function runConfig(config: Config, env: Environment) {
  const missing = Object.values(REVIEW_CONTACT).filter((name) => !env[name]?.trim());
  if (missing.length) throw new Error(`Add ${missing.join(", ")} to the ios-release environment's variables: Apple's reviewers reach this contact.`);
  return { ...config, reviewDetails: { ...config.reviewDetails,
    ...Object.fromEntries(Object.entries(REVIEW_CONTACT).map(([field, name]) => [field, env[name]!.trim()])) } };
}

/** The build a version's approved listing record names, and the cycle the evidence binds. */
export function approvedRelease(config: Config, version: string, root = ROOT): { build: string; reviewCycle: string } {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("Name the phone version, such as 1.2.0");
  const path = join(root, ...config.manifest.directory, `${version}.json`);
  let manifest: { release?: { build?: unknown; reviewCycle?: unknown } };
  try { manifest = JSON.parse(readFileSync(path, "utf8")); }
  catch { throw new Error(`No approved listing record for ${version} at ${config.manifest.directory.join("/")}/${version}.json`); }
  const { build, reviewCycle } = manifest.release ?? {};
  if (typeof build !== "string" || typeof reviewCycle !== "string") throw new Error(`The listing record for ${version} names no build or review cycle`);
  return { build, reviewCycle };
}

/** Every address a listing file names: the privacy policy, support and marketing pages. */
export function listingPages(config: Config, root = ROOT): string[] {
  const pages = new Set<string>();
  for (const path of [config.listing.sourcePath, ...config.listing.localizations.map((each) => each.sourcePath)]) {
    for (const match of readFileSync(join(root, ...path), "utf8").matchAll(/^(?:Privacy Policy|Support|Marketing) URL: `(https:\/\/[^`]+)`$/gm)) pages.add(match[1]!);
  }
  return [...pages];
}

/** The help site's page that holds the video of the app joined to a real computer, which the review notes name. */
export const PAIRING_VIDEO_PAGE = "https://docs.getinfinitary.com/iphone-and-ipad/";
/** An embedded video: an HTML video element, or a YouTube or Vimeo player. */
export const holdsVideo = (html: string) => /<video[\s>]|youtube(?:-nocookie)?\.com\/embed\/|player\.vimeo\.com\/video\//i.test(html);

/** The part of the phone check that drives the sample, at the build's own source. */
export const SAMPLE_PART = "ios/Infinitary/InfinitaryUITests/PhoneJourney+Sample.swift";

type GitHubRead = (path: string) => Promise<{ status: number; body: any }>;
type Fetch = (url: string) => Promise<{ status: number; text(): Promise<string> }>;
type Layer = { id: string; status: "pass" | "fail"; detail: string };

/**
 * The TestFlight run that built `build` (its number is the run number past the archived offset, then the attempt;
 * scripts/phone-release.ts), passed its phone check, which deals every part on every device, from a source holding the
 * sample part, and uploaded the build.
 */
export async function phoneCheckLayer(read: GitHubRead, repository: string, build: string, offset: number): Promise<Layer> {
  const id = "phone-check";
  const [number, attempt] = build.split(".").map(Number);
  const runNumber = number! - offset;
  if (!Number.isInteger(runNumber) || runNumber < 1 || attempt !== 1) return { id, status: "fail", detail: `Build ${build} is not one the TestFlight workflow numbers` };
  type Run = { id: number; run_number: number; conclusion: string | null; head_sha: string };
  let run: Run | undefined;
  for (let page = 1; !run && page <= 10; page++) {
    const answer = await read(`/repos/${repository}/actions/workflows/ios-release.yml/runs?event=workflow_dispatch&branch=main&per_page=100&page=${page}`);
    if (answer.status !== 200) return { id, status: "fail", detail: `The TestFlight runs could not be read (${answer.status})` };
    const runs = answer.body.workflow_runs as Run[];
    run = runs.find((each) => each.run_number === runNumber);
    if (runs.length < 100) break;
  }
  if (!run) return { id, status: "fail", detail: `No TestFlight run on main built ${build}` };
  if (run.conclusion !== "success") return { id, status: "fail", detail: `The TestFlight run that built ${build} ended ${run.conclusion ?? "unfinished"}` };
  const jobs = await read(`/repos/${repository}/actions/runs/${run.id}/jobs?per_page=100`);
  if (jobs.status !== 200) return { id, status: "fail", detail: `The TestFlight run's jobs could not be read (${jobs.status})` };
  const named = (jobs.body.jobs as { name: string; conclusion: string | null }[]);
  const phone = named.filter((job) => /Phone checks \(job \d+ of \d+/.test(job.name));
  if (!phone.length) return { id, status: "fail", detail: "The TestFlight run had no phone check jobs" };
  const failed = phone.filter((job) => job.conclusion !== "success");
  if (failed.length) return { id, status: "fail", detail: `The phone check did not pass: ${failed.map((job) => job.name).join(", ")}` };
  if (named.find((job) => job.name.endsWith("Sign and upload"))?.conclusion !== "success") return { id, status: "fail", detail: "The TestFlight run did not upload its build" };
  const sample = await read(`/repos/${repository}/contents/${SAMPLE_PART.split("/").map(encodeURIComponent).join("/")}?ref=${run.head_sha}`);
  if (sample.status !== 200) return { id, status: "fail", detail: `Build ${build}'s source has no sample part, so its phone check never drove the sample` };
  return { id, status: "pass", detail: `TestFlight run ${run.id} passed its ${phone.length} phone check jobs, the sample part among them, and uploaded ${build}` };
}

export async function pagesLayer(fetchPage: Fetch, pages: string[]): Promise<Layer> {
  const failed: string[] = [];
  for (const page of pages) {
    const status = await fetchPage(page).then((answer) => answer.status, () => 0);
    if (status !== 200) failed.push(`${page} (${status || "no answer"})`);
  }
  return failed.length ? { id: "listing-pages", status: "fail", detail: `These listing pages did not answer: ${failed.join(", ")}` }
    : { id: "listing-pages", status: "pass", detail: `All ${pages.length} listing pages answered` };
}

export async function videoLayer(fetchPage: Fetch): Promise<Layer> {
  const answer = await fetchPage(PAIRING_VIDEO_PAGE).catch(() => undefined);
  const html = answer?.status === 200 ? await answer.text() : "";
  return holdsVideo(html) ? { id: "pairing-video", status: "pass", detail: `${PAIRING_VIDEO_PAGE} holds the pairing video` }
    : { id: "pairing-video", status: "fail", detail: `${PAIRING_VIDEO_PAGE} holds no video, and the review notes send reviewers there for one` };
}

/** The evidence the tool's `demoPreflight` check reads: a pass only when every configured layer passed. */
export function evidenceDocument(config: Config, reviewCycle: string, layers: Layer[], now: Date) {
  const missing = config.evidence.layers.filter((id) => !layers.some((layer) => layer.id === id));
  if (missing.length) throw new Error(`No check produced ${missing.join(", ")}`);
  return {
    gate: config.evidence.gateName,
    schemaVersion: config.evidence.schemaVersion,
    verdict: layers.every((layer) => layer.status === "pass") ? "pass" : "fail",
    config: { reviewCycle },
    layers,
    generatedUtc: now.toISOString().replace(/\.\d{3}Z$/, "Z"),
  };
}

async function main(env: Environment) {
  const [command, ...rest] = process.argv.slice(2);
  const config = readConfig();
  if (command === "config") {
    const out = rest[0] === "--out" ? rest[1] : undefined;
    if (!out) throw new Error("Pass --out with the run's own settings file");
    writeFileSync(out, `${JSON.stringify(runConfig(config, env), null, 2)}\n`, { mode: 0o600 });
    return;
  }
  if (command === "evidence") {
    const repository = env.GITHUB_REPOSITORY ?? "";
    if (repository !== config.github.repository) throw new Error(`Evidence comes only from ${config.github.repository}`);
    const token = env.GITHUB_TOKEN;
    if (!token) throw new Error("Pass GITHUB_TOKEN to read the TestFlight run");
    const { build, reviewCycle } = approvedRelease(config, env[config.env.version] ?? "");
    const read: GitHubRead = async (path) => {
      const answer = await fetch(`https://api.github.com${path}`, { headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" } });
      return { status: answer.status, body: answer.status === 200 ? await answer.json() : undefined };
    };
    const fetchPage: Fetch = (url) => fetch(url, { redirect: "follow", signal: AbortSignal.timeout(20_000) });
    const layers = [
      await phoneCheckLayer(read, repository, build, readPhoneReleaseArchive(repository)?.lastRun ?? 0),
      await pagesLayer(fetchPage, listingPages(config)),
      await videoLayer(fetchPage),
    ];
    for (const layer of layers) console.error(`${layer.status === "pass" ? "Passed" : "Failed"} ${layer.id}: ${layer.detail}`);
    const document = evidenceDocument(config, reviewCycle, layers, new Date());
    if (document.verdict !== "pass") throw new Error("The App Store evidence did not pass; nothing goes to Apple");
    process.stdout.write(Buffer.from(JSON.stringify(document)).toString("base64"));
    return;
  }
  throw new Error("Use config --out <file> or evidence");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main(process.env);
