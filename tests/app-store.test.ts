import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  evidenceDocument,
  holdsVideo,
  listingPages,
  pagesLayer,
  phoneCheckLayer,
  REVIEW_CONTACT,
  runConfig,
  videoLayer,
} from "../scripts/app-store.ts";
import {
  exportedPictures,
  opaqueRgbPng,
  storePictureSource,
} from "../scripts/app-store-pictures.ts";

// INF-7401's approved plan, piece 3: the App Store listing in all ten languages, pictures from the phone check, review
// notes, a main-only App Store step running the shared tool, and evidence that the build's phone check passed with the
// sample and the listing pages answer (docs/ios.md, "App Store releases").

const config = JSON.parse(readFileSync("packaging/app-store/app-review.config.json", "utf8"));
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
    expect([...(section(text, "Keywords") ?? "")].length).toBeLessThanOrEqual(100);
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
      REVIEW_CONTACT.contactPhone,
    );
  });
});

describe("the App Store evidence", () => {
  const repository = "infinitary-labs/infinitary-apps";
  // Jobs of run 46183227321, the TestFlight run of 0.24.0, as GitHub lists them.
  const jobs = [
    ["Requested TestFlight · Check source and version", "success"],
    [
      "Requested TestFlight · Phone checks / Requested TestFlight · Phone checks (job 2 of 7: iPad)",
      "success",
    ],
    [
      "Requested TestFlight · Phone checks / Requested TestFlight · Phone checks (job 3 of 7: iPhone, iPad)",
      "success",
    ],
    [
      "Requested TestFlight · Phone checks / Requested TestFlight · Join the phone part times",
      "success",
    ],
    ["Requested TestFlight · Sign and upload", "success"],
  ].map(([name, conclusion]) => ({ name, conclusion }));
  const github =
    ({ phone = "success", sample = 200 } = {}) =>
    async (path: string) => {
      if (path.includes("/workflows/ios-release.yml/runs"))
        return {
          status: 200,
          body: {
            workflow_runs: [
              {
                id: 46183227321,
                run_number: 23,
                conclusion: "success",
                head_sha: "47b2261d".padEnd(40, "0"),
                head_branch: "main",
              },
            ],
          },
        };
      if (path.endsWith("/actions/runs/46183227321/jobs?per_page=100"))
        return {
          status: 200,
          body: {
            jobs: jobs.map((job, index) => (index === 2 ? { ...job, conclusion: phone } : job)),
          },
        };
      if (
        path.includes(
          "/contents/ios/Infinitary/InfinitaryUITests/PhoneJourney%2BSample.swift?ref=47b2261d",
        )
      )
        return { status: sample, body: {} };
      return { status: 404, body: undefined };
    };

  // A build number is the run number past the archived offset, then the attempt (scripts/phone-release.ts).
  it("passes the phone check of the run that built the build", async () => {
    expect(await phoneCheckLayer(github(), repository, "123.1", 100)).toMatchObject({
      id: "phone-check",
      status: "pass",
    });
    expect(await phoneCheckLayer(github(), repository, "124.1", 100)).toMatchObject({
      status: "fail",
      detail: "No TestFlight run on main built 124.1",
    });
  });

  it("fails a build whose phone check failed, or whose source has no sample", async () => {
    expect(
      await phoneCheckLayer(github({ phone: "failure" }), repository, "123.1", 100),
    ).toMatchObject({ status: "fail", detail: expect.stringContaining("job 3 of 7") });
    expect(await phoneCheckLayer(github({ sample: 404 }), repository, "123.1", 100)).toMatchObject({
      status: "fail",
      detail: expect.stringContaining("no sample part"),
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

  // Apple refuses a store picture with an alpha channel: RGB8 with no alpha (colour type 2), the same pixels.
  it("turns a simulator's RGBA picture into an RGB one of the same size and pixels", () => {
    // A simulator picture the phone check took, kept as RGBA (colour type 6).
    const source = readFileSync("release-notes/pictures/native-phone-crew-scene-light.png");
    expect(source[25]).toBe(6);
    const { png, width, height } = opaqueRgbPng(source);
    expect([png.readUInt32BE(16), png.readUInt32BE(20), png[24], png[25], png[28]]).toEqual([
      source.readUInt32BE(16),
      source.readUInt32BE(20),
      8,
      2,
      0,
    ]);
    expect([width, height]).toEqual([source.readUInt32BE(16), source.readUInt32BE(20)]);
    // One IDAT of unfiltered rows, three bytes a pixel; converting it again changes nothing.
    expect(inflateSync(png.subarray(41, 41 + png.readUInt32BE(33))).length).toBe(
      height * (1 + width * 3),
    );
    expect(opaqueRgbPng(png).png.equals(png)).toBe(true);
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
