import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { data, Evaluator, Lexer, Parser } from "@actions/expressions";
import { afterAll, describe, expect, it } from "vitest";
import {
  approvedRelease,
  evidenceDocument,
  holdsVideo,
  listingPages,
  pagesLayer,
  phoneCheckLayer,
  RELEASE_TYPE,
  REVIEW_CONTACT,
  runConfig,
  SAMPLE_PASSES,
  videoLayer,
} from "../scripts/app-store.ts";
import { exportedPictures, storePictureSource } from "../scripts/app-store-pictures.ts";

// INF-7401's approved plan, piece 3: the App Store listing in all ten languages, pictures from the phone check, review
// notes, a main-only App Store step running the shared tool, and evidence that the build's phone check passed with the
// sample and the listing pages answer (docs/ios.md, "App Store releases").

const config = JSON.parse(readFileSync("packaging/app-store/app-review.config.json", "utf8"));
const scratch: string[] = [];
afterAll(() => {
  for (const folder of scratch) rmSync(folder, { recursive: true, force: true });
});
const section = (text: string, heading: string) => {
  const start = text.indexOf(`\n## ${heading}\n`);
  if (start < 0) return undefined;
  const body = text.slice(start + heading.length + 5);
  return body.slice(0, body.indexOf("\n## ") < 0 ? undefined : body.indexOf("\n## ")).trim();
};
const listings: [string, string][] = [
  ["en-US", config.listing.sourcePath],
  ...config.listing.localizations.map((each: { locale: string; sourcePath: string[] }) => [
    each.locale,
    each.sourcePath,
  ]),
].map(([locale, path]) => [locale, readFileSync(join(...path), "utf8")]);

describe("the App Store listing", () => {
  // The captain's pick on INF-7401: all ten of the app's languages.
  it("is in the app's ten languages, by App Store Connect's codes", () => {
    expect(listings.map(([locale]) => locale)).toEqual([
      "en-US",
      "zh-Hans",
      "zh-Hant",
      "ja",
      "ko",
      "es-ES",
      "fr-FR",
      "de-DE",
      "pt-BR",
      "ar-SA",
    ]);
  });

  // Apple's limits for each field; the shared tool checks all of them but the subtitle's.
  it.each(listings)("keeps the %s listing within Apple's limits", (_, text) => {
    expect(section(text, "App name")).toBe("Infinitary");
    expect([...(section(text, "Subtitle") ?? "")].length).toBeLessThanOrEqual(30);
    expect([...(section(text, "Promotional text") ?? "")].length).toBeLessThanOrEqual(170);
    // Apple counts the keywords in bytes: Japanese and Arabic letters take three and two.
    expect(Buffer.byteLength(section(text, "Keywords") ?? "")).toBeLessThanOrEqual(100);
    expect([...(section(text, "Description") ?? "")].length).toBeLessThanOrEqual(4000);
    expect(text).toMatch(/^Privacy Policy URL: `https:\/\/getinfinitary\.com\/privacy\/`$/m);
    expect(text).toMatch(
      /^Support URL: `https:\/\/docs\.getinfinitary\.com\/(?:[a-z-]+\/)?get-help\/`$/m,
    );
    expect(text).toMatch(/^Marketing URL: `https:\/\/getinfinitary\.com\/(?:[a-z-]+\/)?`$/m);
  });

  // The shared tool takes English What's New from each version's record and every other language's from its file.
  it("gives every language but English its own What's New", () => {
    for (const [locale, text] of listings)
      expect(section(text, "What's New") !== undefined, locale).toBe(locale !== "en-US");
  });

  it("names every page a listing links, each once", () => {
    const pages = listingPages(config);
    expect(pages).toContain("https://getinfinitary.com/privacy/");
    expect(pages).toContain("https://docs.getinfinitary.com/ja/get-help/");
    expect(pages).toContain("https://getinfinitary.com/ar/");
    expect(pages).toHaveLength(21);
  });
});

describe("the App Store settings", () => {
  // The plan's settings: free, every version goes live on Apple's approval, the team key, and two categories.
  it("hold the plan's settings", () => {
    expect(config.commerce).toEqual({ kind: "free" });
    expect(config.credentials).toEqual({ jwtStyle: "team" });
    expect(config.protected).toMatchObject({
      primaryCategory: "PRODUCTIVITY",
      secondaryCategory: "DEVELOPER_TOOLS",
    });
    expect(config.reviewDetails.notes.length).toBeLessThanOrEqual(4000);
    expect(config.reviewDetails.demoAccountRequired).toBe(false);
  });

  it("keep the review contact out of the project and add it for one run", () => {
    expect(Object.keys(config.reviewDetails)).not.toContain("contactEmail");
    const env = {
      APP_STORE_REVIEW_FIRST_NAME: "Ada",
      APP_STORE_REVIEW_LAST_NAME: "Lovelace",
      APP_STORE_REVIEW_PHONE: "+15550100",
      APP_STORE_REVIEW_EMAIL: "review@example.invalid",
    };
    expect(runConfig(config, env).reviewDetails).toEqual({
      ...config.reviewDetails,
      contactFirstName: "Ada",
      contactLastName: "Lovelace",
      contactPhone: "+15550100",
      contactEmail: "review@example.invalid",
    });
    expect(() => runConfig(config, { ...env, APP_STORE_REVIEW_PHONE: " " })).toThrow(
      `Add ${REVIEW_CONTACT.contactPhone} to the ios-release environment's secrets`,
    );
  });

  // The captain's pick on INF-7401: every version goes live on approval, the first one too. The tool also takes MANUAL.
  it("refuse a listing record that does not go live on approval", () => {
    const root = mkdtempSync(join(tmpdir(), "app-store-record-"));
    scratch.push(root);
    mkdirSync(join(root, ...config.manifest.directory), { recursive: true });
    const record = (releaseType: string) =>
      writeFileSync(
        join(root, ...config.manifest.directory, "1.0.0.json"),
        JSON.stringify({
          release: {
            version: "1.0.0",
            build: "31.1",
            firstRelease: true,
            reviewCycle: "1.0.0",
            releaseType,
          },
        }),
      );
    record("AFTER_APPROVAL");
    expect(approvedRelease(config, "1.0.0", root)).toEqual({ build: "31.1", reviewCycle: "1.0.0" });
    record("MANUAL");
    expect(() => approvedRelease(config, "1.0.0", root)).toThrow(
      "The listing record for 1.0.0 releases MANUAL; every version goes live on approval (AFTER_APPROVAL)",
    );
    expect(RELEASE_TYPE).toBe("AFTER_APPROVAL");
  });
});

describe("the App Store evidence", () => {
  const repository = "infinitary-labs/infinitary-apps";
  // Run 46183227321, the TestFlight run of 0.24.0, and its first attempt's jobs as GitHub lists them.
  const release = {
    id: 46183227321,
    run_number: 23,
    display_title: "Infinitary 0.24.0 — TestFlight",
    head_sha: "47b2261d94d66d0f502d27d6295bd7ff020e0c1b",
    status: "completed",
    conclusion: "success",
  };
  const status = {
    id: 46190000001,
    run_number: 24,
    display_title: "Infinitary 0.24.0 — check build 123.1",
    head_sha: release.head_sha,
    status: "completed",
    conclusion: "success",
  };
  const phone = "Requested TestFlight · Phone checks / Requested TestFlight · Phone checks";
  const firstAttempt = [
    [141097300852, "Requested TestFlight · Check source and version"],
    [141097392855, "Requested TestFlight · Check Apple readiness"],
    [
      141097483555,
      "Requested TestFlight · Phone checks / Requested TestFlight · Check phone check request",
    ],
    [141097538440, `${phone} (job 1 of 7: iPhone)`],
    [141097538516, `${phone} (job 2 of 7: iPad)`],
    [141097538451, `${phone} (job 3 of 7: iPhone, iPad)`],
    [141097538483, `${phone} (job 4 of 7: iPhone, iPhone Duo)`],
    [141097538527, `${phone} (job 5 of 7: iPhone)`],
    [141097538364, `${phone} (job 6 of 7: iPhone)`],
    [141097538465, `${phone} (job 7 of 7: iPhone)`],
    [
      141106890381,
      "Requested TestFlight · Phone checks / Requested TestFlight · Join the phone part times",
    ],
    [141106957955, "Requested TestFlight · Sign and upload"],
    [141108315881, "Requested TestFlight · Confirm TestFlight availability"],
    [141109238035, "Requested TestFlight · Add the build to external testing"],
  ].map(([id, name]) => ({
    id: id as number,
    name: name as string,
    status: "completed",
    conclusion: "success",
  }));
  // How scripts/test-phone.ts ends each pass in a dealt job's log.
  const logs: Record<number, string> = {
    141097538440:
      "2026-11-28T20:03:11.1234567Z iphone sample: began at 2026-11-28T19:58:40.000Z\n2026-11-28T20:03:11.2345678Z iphone sample: ended with 0 after 4.5 minutes\n",
    141097538516:
      "2026-11-28T20:06:02.1234567Z ipad sample: ended with 0 after 3.9 minutes\n2026-11-28T20:09:40.1234567Z ipad panels: ended with 0 after 3.6 minutes\n",
  };
  type Options = {
    jobs?: typeof firstAttempt;
    latest?: typeof firstAttempt;
    runs?: (typeof release)[];
    logs?: Record<number, string | undefined>;
  };
  const github =
    ({ jobs = firstAttempt, latest = firstAttempt, runs = [release] }: Options = {}) =>
    async (path: string) => {
      if (path.includes("/workflows/ios-release.yml/runs"))
        return { status: 200, body: { workflow_runs: runs } };
      if (path.endsWith(`/actions/runs/${release.id}/attempts/1/jobs?per_page=100`))
        return { status: 200, body: { jobs } };
      if (path.endsWith(`/actions/runs/${release.id}/jobs?per_page=100`))
        return { status: 200, body: { jobs: latest } };
      if (path.endsWith(`/actions/runs/${status.id}/jobs?per_page=100`))
        return {
          status: 200,
          body: {
            jobs: [
              {
                id: 1,
                name: "Requested TestFlight status · Confirm TestFlight availability",
                status: "completed",
                conclusion: "success",
              },
            ],
          },
        };
      return { status: 404, body: undefined };
    };
  const readLog =
    (kept: Record<number, string | undefined> = logs) =>
    async (job: number) =>
      job in kept ? kept[job] : "";
  const ended = (jobs: typeof firstAttempt, name: string, conclusion: string) =>
    jobs.map((job) => (job.name.endsWith(name) ? { ...job, conclusion } : job));

  // The sample runs on the iPhone and on the iPad (scripts/phone-test-plan.ts).
  it("passes the build's phone check when every dealt job passed and the sample passed on both devices", async () => {
    expect(SAMPLE_PASSES).toEqual(["iphone sample", "ipad sample"]);
    expect(await phoneCheckLayer(github(), readLog(), repository, "123.1", 100)).toEqual({
      id: "phone-check",
      status: "pass",
      detail:
        "TestFlight run 46183227321 uploaded 123.1, Apple confirmed it, and its first attempt passed all 7 phone check jobs, iphone sample and ipad sample among them",
    });
    expect(await phoneCheckLayer(github(), readLog(), repository, "124.1", 100)).toMatchObject({
      status: "fail",
      detail: "No TestFlight run on main built 124.1",
    });
  });

  it("fails a passing run whose deal left out the sample, or kept no log", async () => {
    expect(
      await phoneCheckLayer(
        github(),
        readLog({
          ...logs,
          141097538516:
            "2026-11-28T20:09:40.1234567Z ipad panels: ended with 0 after 3.6 minutes\n",
        }),
        repository,
        "123.1",
        100,
      ),
    ).toMatchObject({
      status: "fail",
      detail: "The phone check's logs show no passed ipad sample",
    });
    expect(
      await phoneCheckLayer(
        github(),
        readLog({
          ...logs,
          141097538516:
            "2026-11-28T20:06:02.1234567Z ipad sample: ended with 1 after 3.9 minutes\n",
        }),
        repository,
        "123.1",
        100,
      ),
    ).toMatchObject({
      status: "fail",
      detail: "The phone check's logs show no passed ipad sample",
    });
    expect(
      await phoneCheckLayer(
        github(),
        readLog({ ...logs, 141097538451: undefined }),
        repository,
        "123.1",
        100,
      ),
    ).toMatchObject({
      status: "fail",
      detail: `GitHub keeps no log of ${phone} (job 3 of 7: iPhone, iPad), so nothing shows the sample passed`,
    });
  });

  it("fails a first attempt whose phone check failed, missed a dealt job or did not upload", async () => {
    expect(
      await phoneCheckLayer(
        github({ jobs: ended(firstAttempt, "(job 3 of 7: iPhone, iPad)", "failure") }),
        readLog(),
        repository,
        "123.1",
        100,
      ),
    ).toMatchObject({
      status: "fail",
      detail: `The phone check did not pass: ${phone} (job 3 of 7: iPhone, iPad)`,
    });
    expect(
      await phoneCheckLayer(
        github({ jobs: firstAttempt.filter((job) => !job.name.endsWith("(job 7 of 7: iPhone)")) }),
        readLog(),
        repository,
        "123.1",
        100,
      ),
    ).toMatchObject({
      status: "fail",
      detail: "The TestFlight run's first attempt does not hold every dealt phone check job",
    });
    expect(
      await phoneCheckLayer(
        github({ jobs: ended(firstAttempt, "Sign and upload", "failure") }),
        readLog(),
        repository,
        "123.1",
        100,
      ),
    ).toMatchObject({
      status: "fail",
      detail: "The TestFlight run's first attempt did not upload 123.1",
    });
  });

  // Testers having the build is the desktop phone order's reading (scripts/phone-order.ts, testFlightBuilds).
  it("takes Apple's confirmation from the run or a later status check, not from how the run ended", async () => {
    const lateFailure = ended(firstAttempt, "Add the build to external testing", "failure");
    expect(
      await phoneCheckLayer(
        github({ runs: [{ ...release, conclusion: "failure" }], latest: lateFailure }),
        readLog(),
        repository,
        "123.1",
        100,
      ),
    ).toMatchObject({ status: "pass" });
    const unconfirmed = ended(firstAttempt, "Confirm TestFlight availability", "failure");
    expect(
      await phoneCheckLayer(
        github({ runs: [status, release], latest: unconfirmed }),
        readLog(),
        repository,
        "123.1",
        100,
      ),
    ).toMatchObject({ status: "pass" });
    expect(
      await phoneCheckLayer(github({ latest: unconfirmed }), readLog(), repository, "123.1", 100),
    ).toMatchObject({
      status: "fail",
      detail: "Apple never confirmed build 123.1 on TestFlight",
    });
  });

  it("fails a listing page that does not answer", async () => {
    const answering = async (url: string) => ({
      status: url.endsWith("/ko/") ? 404 : 200,
      text: async () => "",
    });
    expect(
      await pagesLayer(answering, ["https://getinfinitary.com/", "https://getinfinitary.com/ko/"]),
    ).toEqual({
      id: "listing-pages",
      status: "fail",
      detail: "These listing pages did not answer: https://getinfinitary.com/ko/ (404)",
    });
  });

  // The review notes send reviewers to the help site's iPhone page for the pairing video.
  it("passes the pairing video only once the help page embeds one", async () => {
    expect(holdsVideo('<video controls src="/pairing.mp4">')).toBe(true);
    expect(holdsVideo('<iframe src="https://www.youtube-nocookie.com/embed/abc">')).toBe(true);
    expect(holdsVideo("<p>Pair your phone</p>")).toBe(false);
    expect(
      await videoLayer(async () => ({ status: 200, text: async () => "<h1>iPhone and iPad</h1>" })),
    ).toMatchObject({ status: "fail" });
  });

  // The shared tool's demoPreflight check reads this envelope.
  it("is a pass only when every layer the settings name passed", () => {
    const layers = config.evidence.layers.map((id: string) => ({
      id,
      status: "pass" as const,
      detail: "",
    }));
    const now = new Date("2026-11-30T20:00:00.123Z");
    expect(evidenceDocument(config, "1.0.0", layers, now)).toEqual({
      gate: "infinitary-app-store-evidence",
      schemaVersion: 1,
      verdict: "pass",
      config: { reviewCycle: "1.0.0" },
      layers,
      generatedUtc: "2026-11-30T20:00:00Z",
    });
    expect(
      evidenceDocument(config, "1.0.0", [{ ...layers[0], status: "fail" }, ...layers.slice(1)], now)
        .verdict,
    ).toBe("fail");
    expect(() => evidenceDocument(config, "1.0.0", layers.slice(1), now)).toThrow(
      "No check produced phone-check",
    );
  });
});

describe("the App Store pictures", () => {
  it("come from the sample part's pictures on the store's devices", () => {
    expect(
      config.listing.screenshotSpecs.flatMap((spec: { displayType: string; files: string[] }) =>
        spec.files.map((file) => storePictureSource(spec.displayType, file)),
      ),
    ).toEqual(
      ["iphone", "ipad"].flatMap((device) =>
        ["home", "reply", "tasks", "crewmate", "activity"].map((name) => ({
          device,
          picture: `sample-${name}`,
        })),
      ),
    );
  });

  it("finds each picture the sample part kept in an exported result", () => {
    const manifest = [
      {
        testIdentifier: "PhoneJourney/testSample()",
        attachments: [
          {
            exportedFileName: "A1.png",
            suggestedHumanReadableName: "sample-home_0_2B8F4C1E-1D3A-4B6C-9E2F-0A1B2C3D4E5F.png",
          },
          {
            exportedFileName: "A2.png",
            suggestedHumanReadableName: "sample-reply_0_3C9F4C1E-1D3A-4B6C-9E2F-0A1B2C3D4E5F.png",
          },
          { exportedFileName: "A3.txt", suggestedHumanReadableName: "phone-log.txt" },
        ],
      },
    ];
    expect(exportedPictures(manifest)).toEqual(
      new Map([
        ["sample-home", "A1.png"],
        ["sample-reply", "A2.png"],
      ]),
    );
  });
});

describe("the App Store workflows", () => {
  const yaml = createRequire(
    createRequire(import.meta.url).resolve("electron-builder/package.json"),
  )("js-yaml");
  const read = (file: string) => yaml.load(readFileSync(`.github/workflows/${file}`, "utf8"));
  type Step = {
    name?: string;
    uses?: string;
    if?: string;
    env?: Record<string, string>;
    with?: Record<string, string>;
  };
  // GitHub's own expression reader, as tests/phone-release.test.ts uses it; a missing condition runs on success.
  const holds = (expression: string | undefined, contexts: Record<string, unknown>) => {
    const raw = String(expression ?? "true").replace(/^\$\{\{\s*|\s*\}\}$/g, "");
    const ast = new Parser(new Lexer(raw).lex().tokens, Object.keys(contexts), []).parse();
    return (
      new Evaluator(ast, JSON.parse(JSON.stringify(contexts), data.reviver), new Map())
        .evaluate()
        .coerceString() === "true"
    );
  };
  const secrets = (step: Step) =>
    [...JSON.stringify([step.env, step.with]).matchAll(/secrets\.(\w+)/g)].map((match) => match[1]);
  const step = read("app-store.yml");
  const running = (job: string, mode: string) =>
    (step.jobs[job].steps as Step[]).filter((each) =>
      holds(each.if, { inputs: { mode, version: "1.0.0", confirm: "1.0.0" } }),
    );
  const APPLE = [
    "APP_STORE_VARIABLE_TOKEN",
    "COMPANY_APP_STORE_CONNECT_KEY_ID",
    "COMPANY_APP_STORE_CONNECT_ISSUER_ID",
    "COMPANY_APP_STORE_CONNECT_API_KEY",
  ];
  const CONTACT = Object.values(REVIEW_CONTACT);

  // Review finding on INF-7413: the Apple key and the variable token reach only the step that runs the tool with Apple.
  it.each(["verify", "create-version", "assemble", "submit"])(
    "gives each %s step only the secrets it needs",
    (mode) => {
      const held = running("apple", mode)
        .map((each) => [each.name ?? each.uses, secrets(each)] as const)
        .filter(([, names]) => names.length);
      expect(Object.fromEntries(held)).toEqual({
        "actions/checkout@11d5960a326750d5838078e36cf38b85af677262": [
          "APP_REVIEW_SUBMIT_READ_TOKEN",
        ],
        ...(mode === "verify"
          ? {}
          : {
              "Write this run's settings with the review contact": CONTACT,
              "Run the shared tool's step with Apple": APPLE,
            }),
      });
      expect(running("apple", mode).some((each) => each.name === "Gather the evidence")).toBe(
        mode !== "create-version",
      );
    },
  );

  it("checks the release type before it reads the tool or opens the journal, in the release environment", () => {
    for (const job of ["prepare", "apple"]) {
      const names = (step.jobs[job].steps as Step[]).map((each) => each.name ?? each.uses ?? "");
      const tool = (step.jobs[job].steps as Step[]).findIndex((each) => secrets(each).length);
      expect(names.indexOf("Check the version goes live on approval"), job).toBeGreaterThan(-1);
      expect(names.indexOf("Check the version goes live on approval"), job).toBeLessThan(tool);
      expect(step.jobs[job].environment, job).toBe("ios-release");
    }
  });

  // An unarmed watch skips the job that holds the release secrets.
  it("watches only while a version is submitted", () => {
    const job = read("app-store-watch.yml").jobs.watch;
    const github = { repository: "infinitary-labs/infinitary-apps", ref: "refs/heads/main" };
    expect(holds(job.if, { github, vars: { APP_STORE_REVIEW_VERSION: "" } })).toBe(false);
    expect(holds(job.if, { github, vars: {} })).toBe(false);
    expect(holds(job.if, { github, vars: { APP_STORE_REVIEW_VERSION: "1.0.0" } })).toBe(true);
  });
});
