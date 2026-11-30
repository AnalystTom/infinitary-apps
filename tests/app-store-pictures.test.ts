import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { opaqueRgbPng, swiftScript } from "../scripts/app-store-pictures.ts";

// INF-7401's approved plan, piece 3: the App Store's pictures come from the phone check as PNGs Apple accepts, which
// have no alpha channel (docs/ios.md, "The pictures"). The conversion is ImageIO's, so it runs on a Mac.

const folder = mkdtempSync(join(tmpdir(), "app-store-pictures-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
// Read raw, apart from the conversion: size, alpha channel, a digest of every colour, and colours at named points.
const read = (path: string, ...points: string[]) =>
  JSON.parse(swiftScript("tests/fixtures/app-store/png-pixels.swift", [path, ...points]).stdout);

describe.runIf(process.platform === "darwin")("an App Store picture", () => {
  it("keeps a simulator picture's size and every colour, with no alpha channel", () => {
    // A picture the phone check took on a simulator, kept with an alpha channel.
    const source = "release-notes/pictures/native-phone-crew-scene-light.png";
    const out = join(folder, "crew.png");
    expect(opaqueRgbPng(source, out)).toEqual({ width: 1344, height: 756 });
    const before = read(source, "400,300", "1000,200");
    const after = read(out, "400,300", "1000,200");
    expect(before.alpha).toBe(true);
    expect(after).toMatchObject({
      width: 1344,
      height: 756,
      alpha: false,
      colours: before.colours,
    });
    // A card's edge and the scene's background, as the source holds them.
    expect([after["400,300"], after["1000,200"]]).toEqual([
      [235, 240, 246],
      [238, 241, 247],
    ]);
  }, 60_000);

  it("refuses a picture with a pixel that is not opaque", () => {
    // The tray icon is a template image, drawn on a transparent ground.
    expect(() => opaqueRgbPng("src/main/assets/trayIcon.png", join(folder, "tray.png"))).toThrow(
      "The picture is not opaque at 0, 0",
    );
  }, 60_000);
});
