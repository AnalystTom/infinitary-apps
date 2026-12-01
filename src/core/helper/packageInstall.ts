import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Writable } from "node:stream";
import { FETCH_APP_PATH } from "@shared/connection";
import type { DeviceGrant } from "@shared/devices";
import { REMOTE_LOGIN_TIME_LIMIT_MS } from "@shared/remoteLogin";
import {
  SYSTEM_PACKAGE_KINDS,
  type SystemPackageKind,
  type WorkPackageAnswer,
} from "@shared/workUpdate";
import { fetchFromHome } from "../devices/dial";
import {
  STAGE_DEB_LINE,
  STAGE_INSTALL_LINE,
  STAGE_KEPT_LINE,
  STAGE_READY_LINE,
  STAGE_RECEIVED_LINE,
  SUDO_PROMPT,
  sudoRejected,
  sudoStageCommand,
  writeSecret,
} from "../devices/ubuntuPackage";
import { hostEnv } from "../hostEnv";
import { PACKAGE_TYPE_FILE } from "../update/linuxInstall";
import { homeDialOptions } from "./route";

/**
 * Installing its package (docs/helper.md, "Installing its package"): a Linux
 * computer that runs work from its system package is sent the home's deb
 * over its own connection, and installs it here with the account's
 * password the captain typed on the home. Root receives and installs the
 * deb with `STAGE_AS_ROOT` and `INSTALL_AS_ROOT`, the same steps Remote
 * Login runs, so the deb lives only in a folder root makes and removes.
 */

/** What `STAGE_AS_ROOT` exits with when the deb did not match its size and SHA-256. */
const STAGE_MISMATCH_EXIT = 4;
/** What `INSTALL_AS_ROOT` exits with when root's own copy did not match. */
const INSTALL_MISMATCH_EXIT = 65;

/** What sudo says, in the C locale, of an account it lets run nothing as root. */
const NOT_A_SUDOER =
  /is not in the sudoers file|is not allowed to (run sudo|execute)|may not run sudo/i;

/** The order's request: the password, and the deb's size and SHA-256 its home named. */
export type PackageOrder = { password: string; size: number; sha256: string };

export type PackageInstallOptions = {
  dataDir: string;
  grant: DeviceGrant;
  order: PackageOrder;
  now?: () => number;
  /** The run stops: sudo's step is let go, and nothing installs once it has not begun. */
  signal?: AbortSignal;
  /** Where notes go: the folder's own log. Never the password. */
  log?: (line: string) => void;
  /** The program that runs root's step; this system's `sudo` unless a test stands in its own. */
  sudo?: string;
  /** How long the whole install may take; Remote Login's limit unless a test says. */
  limitMs?: number;
};

/** The answer, without `updating`, which the run answers itself. */
export type PackageInstalled = Exclude<WorkPackageAnswer, { updating: true }> | { installed: true };

/**
 * Which system package this run comes from, as that package names itself in
 * its resources folder; null for any other run, such as an AppImage or a
 * development run.
 */
export function packageKindHere(resourcesDir: string | undefined): SystemPackageKind | null {
  if (!resourcesDir) return null;
  try {
    const named = readFileSync(join(resourcesDir, PACKAGE_TYPE_FILE), "utf8").trim();
    return (SYSTEM_PACKAGE_KINDS as readonly string[]).includes(named)
      ? (named as SystemPackageKind)
      : null;
  } catch {
    return null;
  }
}

/**
 * Whether this account may run root's step: with no password, with one, or
 * not at all. sudo's own words are read in the C locale, where they are
 * the same on every Ubuntu.
 */
async function sudoRight(sudo: string): Promise<"free" | "password" | "no"> {
  const probe = spawn(sudo, ["-n", "true"], {
    env: { ...hostEnv(), LC_ALL: "C" },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let said = "";
  probe.stderr.setEncoding("utf8");
  probe.stderr.on("data", (chunk: string) => {
    if (said.length < 4096) said += chunk;
  });
  const code = await new Promise<number | null>((resolve) => {
    probe.once("error", () => resolve(null));
    probe.once("close", resolve);
  });
  if (code === 0) return "free";
  return /a password is required/i.test(said) ? "password" : "no";
}

/**
 * Gets the home's deb and installs it here under sudo, the password on
 * sudo's input once and zeroed. Answers `installed` once the installer
 * finished, or why nothing was installed: `wrong` when sudo refused the
 * password, `refused` when this account may not install software, or
 * `failed` with the step that stopped it.
 */
export async function installPackageHere(
  options: PackageInstallOptions,
): Promise<PackageInstalled> {
  const { order } = options;
  const log = options.log ?? (() => {});
  const sudo = options.sudo ?? "sudo";
  // The password's bytes, zeroed whatever happens; never logged or written anywhere else.
  const secret = Buffer.from(order.password, "utf8");
  try {
    const right = await sudoRight(sudo);
    if (right === "no") return { refused: "cannot-install" };
    const [, ...args] = sudoStageCommand(order.size, order.sha256, right === "password");
    const child = spawn(sudo, args, {
      env: { ...hostEnv(), LC_ALL: "C" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const stop = () => child.kill("SIGTERM");
    const limit = setTimeout(stop, options.limitMs ?? REMOTE_LOGIN_TIME_LIMIT_MS);
    options.signal?.addEventListener("abort", stop, { once: true });
    const ready = heard();
    const received = heard();
    let wrong = false;
    let mayNot = false;
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      out += chunk;
      const lines = out.split("\n");
      if (lines.includes(STAGE_READY_LINE)) ready.hear(true);
      if (lines.includes(STAGE_RECEIVED_LINE)) received.hear(true);
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      if (err.length < 16_384) err += chunk;
      // An account sudo asks a password of may still not be let install, once it typed it.
      if (NOT_A_SUDOER.test(err)) {
        mayNot = true;
        ready.hear(false);
        stop();
        return;
      }
      // sudo asked again, or said the password did not work: nothing more is sent.
      if (err.split(SUDO_PROMPT).length > 2 || sudoRejected(err)) {
        wrong = true;
        ready.hear(false);
        stop();
      }
    });
    // A broken input is the step's own end, which its exit says.
    child.stdin.on("error", () => {});
    const exited = new Promise<number | null>((resolve) => {
      child.once("error", () => resolve(null));
      child.once("close", (code) => resolve(code));
    });
    void exited.then(() => {
      ready.hear(false);
      received.hear(false);
    });
    let fetched = true;
    let installing = false;
    try {
      if (right === "password") await writeSecret(secret, child.stdin);
      if (await ready.said) {
        child.stdin.write(`${STAGE_DEB_LINE}\n`);
        try {
          const sent = await fetchDeb(options, child.stdin);
          fetched = sent === order.size;
        } catch (error) {
          // i18n-exempt: the folder's own log, which no person is shown
          log(`could not get the package from the home: ${String(error)}`);
          fetched = false;
        }
        if (fetched && (await received.said)) {
          installing = true;
          child.stdin.end(`${STAGE_INSTALL_LINE}\n`);
        } else child.stdin.end();
      } else child.stdin.end();
      const code = await exited;
      if (out.split("\n").includes(STAGE_KEPT_LINE))
        // i18n-exempt: the folder's own log, which no person is shown
        log("could not confirm the package's folder was removed");
      if (mayNot) return { refused: "cannot-install" };
      if (wrong) return { wrong: true };
      if (!fetched) return { failed: "fetch" };
      if (!installing)
        return code === STAGE_MISMATCH_EXIT ? { failed: "mismatch" } : { failed: "fetch" };
      if (code === 0) return { installed: true };
      if (code === INSTALL_MISMATCH_EXIT) return { failed: "mismatch" };
      // i18n-exempt: the folder's own log, which no person is shown
      log(`the package's installer ended with ${String(code)}`);
      return { failed: "install" };
    } finally {
      clearTimeout(limit);
      options.signal?.removeEventListener("abort", stop);
    }
  } finally {
    secret.fill(0);
  }
}

/**
 * The home's deb, written into root's step as it arrives and counted: the
 * step's input stays open after it, for the install line.
 */
async function fetchDeb(options: PackageInstallOptions, into: Writable): Promise<number> {
  let sent = 0;
  const sink = new Writable({
    write(chunk: Buffer, _encoding, done) {
      sent += chunk.length;
      if (sent > options.order.size) {
        done(new Error("The package was larger than its home said."));
        return;
      }
      if (into.destroyed) {
        done(new Error("Root's step stopped before the package arrived."));
        return;
      }
      if (into.write(chunk)) {
        done();
        return;
      }
      const go = () => {
        into.off("drain", go);
        into.off("close", go);
        done();
      };
      into.once("drain", go);
      into.once("close", go);
    },
  });
  const dial = homeDialOptions(options.dataDir, options.grant, options.now);
  await fetchFromHome(
    options.grant,
    sink,
    { ...dial, ...(options.signal ? { signal: options.signal } : {}) },
    { path: FETCH_APP_PATH, body: { system: "linux", chip: "x64", package: "deb" } },
  );
  return sent;
}

/** A line root's step says once, or that it never will: the first answer stands. */
function heard(): { said: Promise<boolean>; hear: (yes: boolean) => void } {
  let hear: (yes: boolean) => void = () => {};
  const said = new Promise<boolean>((resolve) => {
    hear = resolve;
  });
  return { said, hear };
}
