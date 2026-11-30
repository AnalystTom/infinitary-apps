/**
 * The App Store's pictures of the phone app: the phone check's `sample` part, run on the store's picture sizes
 * (`PHONE_STORE_SIZES`), keeps a picture at each step; this takes the ones the App Store settings name, as opaque RGB
 * PNGs Apple accepts, into the listing's picture folder (docs/ios.md, "App Store releases").
 *
 *   node scripts/app-store-pictures.ts --evidence <folder outside the working copy>
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { crc32, deflateSync, inflateSync } from "node:zlib";

const ROOT = resolve(import.meta.dirname, "..");
export const APP_STORE_CONFIG = join(ROOT, "packaging/app-store/app-review.config.json");

type ScreenshotSpec = { displayType: string; width: number; height: number; files: string[] };
export type AppStoreConfig = {
  listing: { sourcePath: string[]; screenshotDirectory: string[]; screenshotSpecs: ScreenshotSpec[]; localizations: { locale: string; sourcePath: string[] }[] };
  [key: string]: unknown;
};

/** Which phone check device takes each App Store picture size. */
export const STORE_DEVICES: Readonly<Record<string, "iphone" | "ipad">> = { APP_IPHONE_67: "iphone", APP_IPAD_PRO_3GEN_129: "ipad" };

/** The sample part's picture behind a store file: `iphone-home.png` is the iPhone's `sample-home`. */
export function storePictureSource(displayType: string, file: string): { device: "iphone" | "ipad"; picture: string } {
  const device = STORE_DEVICES[displayType];
  if (!device) throw new Error(`No phone check device takes ${displayType} pictures`);
  const name = new RegExp(`^${device}-([a-z-]+)\\.png$`).exec(file)?.[1];
  if (!name) throw new Error(`${file} is not named ${device}-<sample picture>.png`);
  return { device, picture: `sample-${name}` };
}

const SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");

function chunks(png: Buffer) {
  if (!png.subarray(0, 8).equals(SIGNATURE)) throw new Error("Not a PNG");
  const found: { kind: string; data: Buffer }[] = [];
  for (let offset = 8; offset < png.length; ) {
    const size = png.readUInt32BE(offset);
    found.push({ kind: png.toString("ascii", offset + 4, offset + 8), data: png.subarray(offset + 8, offset + 8 + size) });
    offset += 12 + size;
  }
  return found;
}

const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** A simulator picture (8-bit RGB or RGBA, not interlaced) as an opaque RGB PNG: Apple refuses a store picture with an
 * alpha channel, even one whose every pixel is opaque, and a pixel that is not opaque has no right colour to keep. */
export function opaqueRgbPng(png: Buffer): { png: Buffer; width: number; height: number } {
  const all = chunks(png);
  const header = all.find((chunk) => chunk.kind === "IHDR")!.data;
  const width = header.readUInt32BE(0), height = header.readUInt32BE(4);
  const [depth, colour, , , interlace] = [header[8], header[9], header[10], header[11], header[12]];
  if (depth !== 8 || (colour !== 2 && colour !== 6) || interlace !== 0) throw new Error(`The picture is not 8-bit RGB or RGBA (depth ${depth}, colour type ${colour}, interlace ${interlace})`);
  const channels = colour === 6 ? 4 : 3;
  const stride = width * channels;
  const raw = inflateSync(Buffer.concat(all.filter((chunk) => chunk.kind === "IDAT").map((chunk) => chunk.data)));
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    if (filter > 4) throw new Error(`The picture uses an unknown PNG filter ${filter}`);
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? pixels[y * stride + x - channels]! : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + x]! : 0;
      const corner = y > 0 && x >= channels ? pixels[(y - 1) * stride + x - channels]! : 0;
      const value = line[x]!;
      pixels[y * stride + x] = (filter === 0 ? value : filter === 1 ? value + left : filter === 2 ? value + up
        : filter === 3 ? value + ((left + up) >> 1) : value + paeth(left, up, corner)) & 0xff;
    }
  }
  const rows = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const input = y * stride + x * channels;
      if (channels === 4 && pixels[input + 3] !== 255) throw new Error(`The picture is not opaque at ${x}, ${y}`);
      pixels.copy(rows, y * (1 + width * 3) + 1 + x * 3, input, input + 3);
    }
  }
  const chunk = (kind: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(kind, "ascii"), data]);
    const size = Buffer.alloc(4); size.writeUInt32BE(data.length);
    const checksum = Buffer.alloc(4); checksum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, checksum]);
  };
  const out = Buffer.alloc(13);
  out.writeUInt32BE(width, 0); out.writeUInt32BE(height, 4); out[8] = 8; out[9] = 2;
  return { png: Buffer.concat([SIGNATURE, chunk("IHDR", out), chunk("IDAT", deflateSync(rows, { level: 9 })), chunk("IEND", Buffer.alloc(0))]), width, height };
}

type Attachment = { exportedFileName?: string; suggestedHumanReadableName?: string };

/** The exported attachment `xcresulttool export attachments` kept for each picture name (`picture(_:)`'s names). */
export function exportedPictures(manifest: unknown): Map<string, string> {
  const found = new Map<string, string>();
  const visit = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === "object") {
      const { exportedFileName, suggestedHumanReadableName } = value as Attachment;
      const name = suggestedHumanReadableName && /^(sample-[a-z-]+?)(?:_\d+)*(?:_[0-9A-F-]{36})?\.png$/.exec(suggestedHumanReadableName)?.[1];
      if (exportedFileName && name) {
        if (found.has(name)) throw new Error(`The sample part kept ${name} twice`);
        found.set(name, exportedFileName);
      }
      Object.values(value).forEach(visit);
    }
  };
  visit(manifest);
  return found;
}

async function main() {
  const { values } = parseArgs({ options: { evidence: { type: "string" } } });
  if (!values.evidence) throw new Error("Pass --evidence with a folder outside the working copy");
  const evidence = resolve(values.evidence);
  const config = JSON.parse(readFileSync(APP_STORE_CONFIG, "utf8")) as AppStoreConfig;
  const gate = spawnSync(process.execPath, [join(ROOT, "scripts/test-phone.ts"), "--store-sizes", "--part", "sample",
    "--device", "iphone", "--device", "ipad", "--evidence", join(evidence, "check")], { stdio: "inherit" });
  if (gate.status !== 0) throw new Error("The sample part failed on the store's picture sizes; its pictures stay where they were");
  const exported = new Map<string, Map<string, string>>();
  for (const device of ["iphone", "ipad"]) {
    const bundle = join(evidence, "check", device, "sample", "phone.xcresult");
    const folder = join(evidence, "pictures", device);
    mkdirSync(folder, { recursive: true });
    const run = spawnSync("xcrun", ["xcresulttool", "export", "attachments", "--path", bundle, "--output-path", folder], { stdio: "inherit" });
    if (run.status !== 0) throw new Error(`No pictures could be exported from the ${device}'s result`);
    const names = exportedPictures(JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8")));
    exported.set(device, new Map([...names].map(([name, file]) => [name, join(folder, file)])));
  }
  const target = join(ROOT, ...config.listing.screenshotDirectory);
  mkdirSync(target, { recursive: true });
  const kept = new Set<string>();
  for (const spec of config.listing.screenshotSpecs) {
    for (const file of spec.files) {
      const { device, picture } = storePictureSource(spec.displayType, file);
      const source = exported.get(device)?.get(picture);
      if (!source) throw new Error(`The ${device}'s sample part kept no ${picture} picture`);
      const converted = opaqueRgbPng(readFileSync(source));
      if (converted.width !== spec.width || converted.height !== spec.height)
        throw new Error(`${picture} on the ${device} is ${converted.width} x ${converted.height}, not the App Store's ${spec.width} x ${spec.height}`);
      writeFileSync(join(target, file), converted.png);
      kept.add(file);
      console.log(`${file} from the ${device}'s ${picture}`);
    }
  }
  const stale = readdirSync(target).filter((file) => file.endsWith(".png") && !kept.has(file));
  if (stale.length) console.log(`Pictures the App Store settings no longer name, left for you to remove: ${stale.join(", ")}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
