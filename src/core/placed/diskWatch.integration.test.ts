import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, stat, statfs, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { hostEnv } from "../hostEnv";
import { diskFolders, readDiskFolderSizes } from "./diskFolders";
import { folderGrowth, openFileGrowth, ownedDiskFiles } from "./diskGrowth";
import { readDiskOpenFiles } from "./diskOpenFiles";
import { DiskVolumeReader } from "./diskVolumes";
import { ProcessAttribution, readProcesses } from "./processResources";
import { folderOwners, readWorkingFolders } from "./workingFolders";

it("reports work locations on the same real filesystem once, in bytes", async () => {
  // INF-7973: paths on the same device are one observation, regardless of the folder's role.
  const root = scratchDir("infinitary-disk-volumes-");
  const work = join(root, "work");
  await mkdir(work);
  const before = await statfs(root, { bigint: true });
  const actual = await new DiskVolumeReader().read([
    { path: root, location: { kind: "app-data" } },
    { path: work, location: { kind: "work-area" } },
    { path: root, location: { kind: "app-data" } },
  ]);
  const after = await statfs(root, { bigint: true });
  expect(actual).toEqual({
    incomplete: false,
    volumes: [
      {
        device: (await stat(work, { bigint: true })).dev,
        location: { kind: "app-data" },
        volumeIdentity: expect.stringMatching(/^[a-f0-9]{64}$/),
        totalBytes: Number(after.blocks * after.bsize),
        freeBytes: expect.any(Number),
      },
    ],
  });
  const free = [before, after].map(({ bavail, bsize }) => Number(bavail * bsize));
  // Other work can allocate blocks between the two native observations.
  const tolerance = 16 * 1024 * 1024;
  expect(actual.volumes[0]?.freeBytes).toBeGreaterThanOrEqual(Math.min(...free) - tolerance);
  expect(actual.volumes[0]?.freeBytes).toBeLessThanOrEqual(Math.max(...free) + tolerance);
});

it.skipIf(process.platform !== "linux" && process.platform !== "darwin")(
  "attributes a bounded self-feeding file via real OS descriptors without sending process numbers or absolute paths",
  async () => {
    // INF-7973: a follower reads and writes the same log. The parent grants exactly one append.
    const root = scratchDir("infinitary-disk-follower-");
    const temp = join(root, "temp");
    await mkdir(temp);
    const path = join(temp, "output.log");
    const initial = "Saved build output\n";
    await writeFile(path, initial);
    const taskId = "release-notes";
    const child = spawn(
      process.execPath,
      [
        "-e",
        `
      const fs = require('node:fs');
      const path = process.argv[1];
      const from = fs.openSync(path, 'r');
      const to = fs.openSync(path, 'a');
      let appended = false;
      process.on('message', () => {
        if (appended) return;
        appended = true;
        const line = Buffer.alloc(fs.fstatSync(from).size);
        fs.readSync(from, line);
        fs.writeSync(to, line);
        process.send('appended');
      });
      process.send('open');
    `,
        path,
      ],
      { cwd: temp, env: hostEnv(), stdio: ["ignore", "ignore", "inherit", "ipc"] },
    );
    const opened = once(child, "message");
    const exited = once(child, "exit");
    const folders = await diskFolders([{ root, temp, evidence: join(root, "evidence"), taskId }]);
    const attribution = new ProcessAttribution();
    const frame = async (at: number, owned: boolean) => {
      const processes = await readProcesses();
      if (!processes || !child.pid)
        throw new Error("Native process table did not include the fixture");
      const raw = (await readDiskOpenFiles(processes)).filter((file) => file.pid === child.pid);
      const working = await readWorkingFolders([child.pid]);
      const owners =
        owned && working
          ? attribution.owners(
              processes,
              new Map(),
              new Map(),
              await folderOwners(working, [{ taskId, folders: [temp] }]),
            )
          : new Map();
      return { at, entries: ownedDiskFiles(raw, processes, owners, folders) };
    };
    try {
      expect((await opened)[0]).toBe("open");
      const before = await frame(0, true);
      const unownedBefore = await frame(0, false);
      const appended = once(child, "message");
      child.send("append");
      expect((await appended)[0]).toBe("appended");
      const after = await frame(30_000, true);
      const unownedAfter = await frame(30_000, false);
      const device = (await stat(path, { bigint: true })).dev;
      const program = basename(process.execPath);
      expect(openFileGrowth(before, after)).toEqual([
        {
          device,
          growth: {
            kind: "task-file",
            taskId,
            root: "temp",
            path: "output.log",
            program,
            sizeBytes: Buffer.byteLength(initial) * 2,
            growthBytesPerMinute: Buffer.byteLength(initial) * 2,
            readsItToo: true,
          },
        },
      ]);
      expect(openFileGrowth(unownedBefore, unownedAfter)).toEqual([
        {
          device,
          growth: {
            kind: "other-program",
            program,
            growthBytesPerMinute: Buffer.byteLength(initial) * 2,
          },
        },
      ]);
    } finally {
      if (child.connected) child.disconnect();
      await exited;
    }
  },
);

it("names a task folder that grew after a writer closed its output", async () => {
  // INF-7973: Windows and otherwise unexplained growth use two actual folder measurements.
  const root = scratchDir("infinitary-disk-folder-");
  const temp = join(root, "temp");
  const evidence = join(root, "evidence");
  await Promise.all([mkdir(temp), mkdir(evidence)]);
  const taskId = "release-notes";
  const folders = await diskFolders([{ root, temp, evidence, taskId }]);
  const device = (await stat(temp, { bigint: true })).dev;
  const disk = new Set([device]);
  const before = await readDiskFolderSizes(folders, disk);
  const html = "<!doctype html><title>Release notes</title><h1>Release notes</h1>";
  await writeFile(join(temp, "release-notes.html"), html);
  const file = await stat(join(temp, "release-notes.html"), { bigint: true });
  const basis = process.platform === "win32" ? "logical" : "allocated";
  const bytes = basis === "logical" ? Buffer.byteLength(html) : Number(file.blocks * 512n);
  const after = await readDiskFolderSizes(folders, disk);
  expect(folderGrowth({ at: 0, entries: before }, { at: 60_000, entries: after })).toEqual([
    {
      device,
      growth: {
        kind: "task-folder",
        taskId,
        root: "temp",
        basis,
        sizeBytes: bytes,
        growthBytesPerMinute: bytes,
      },
    },
  ]);
});
