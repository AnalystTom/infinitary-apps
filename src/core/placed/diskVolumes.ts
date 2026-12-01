import { clearTimeout, setTimeout } from "node:timers";
import { Worker } from "node:worker_threads";
import type { DiskLocation } from "@shared/diskResources";
import { hostEnv } from "../hostEnv";

export type VolumeSpace = {
  device: bigint;
  volumeIdentity: string;
  freeBytes: number;
  totalBytes: number;
  location: DiskLocation;
};
export type VolumeRead = { volumes: VolumeSpace[]; incomplete: boolean };
export type DiskPath = { path: string; location: DiskLocation };
const DISK_READ_BUDGET_MS = 150;

// Synchronous native reads on disposable workers never consume the host’s filesystem pool.
const READ_VOLUME = `
  const { parentPort, workerData: path } = require("node:worker_threads");
  const { statSync, statfsSync } = require("node:fs");
  const { createHash } = require("node:crypto");
  try {
    const meta = statSync(path, { bigint: true });
    const fs = statfsSync(path, { bigint: true });
    const current = statSync(path, { bigint: true });
    const root = (entry) => [entry.dev, entry.ino, entry.birthtimeNs].join(":");
    const freeBytes = Number(fs.bavail * fs.bsize);
    const totalBytes = Number(fs.blocks * fs.bsize);
    const stable = root(meta) === root(current);
    parentPort.postMessage(stable && Number.isSafeInteger(freeBytes) && Number.isSafeInteger(totalBytes) &&
      freeBytes >= 0 && totalBytes > 0 && freeBytes <= totalBytes ? {
        device: meta.dev, freeBytes, totalBytes,
        volumeIdentity: createHash("sha256").update(root(current)).digest("hex"),
      } : undefined);
  } catch (error) {
    parentPort.postMessage(error.code === "ENOENT" ? null : undefined);
  }
`;
const VOLUME_WORKER_LIMIT = 8;

type PathReading = Omit<VolumeSpace, "location"> | null | undefined;

function readPath(path: string): Promise<PathReading> {
  return new Promise((resolve) => {
    const worker = new Worker(READ_VOLUME, { eval: true, workerData: path, env: hostEnv() });
    worker.unref();
    worker.once("message", resolve);
    worker.once("error", () => resolve(undefined));
    worker.once("exit", () => resolve(undefined));
  });
}

export class DiskVolumeReader {
  private readonly pending = new Map<string, ReturnType<typeof readPath>>();

  async read(paths: readonly DiskPath[]): Promise<VolumeRead> {
    const results = new Map<string, Awaited<ReturnType<typeof readPath>>>();
    const unique = new Map<string, DiskPath>();
    for (const entry of paths) if (!unique.has(entry.path)) unique.set(entry.path, entry);
    const ordered = [...unique.values()];
    let next = 0;
    const readNext = async () => {
      while (next < ordered.length && !expired) {
        const entry = ordered[next++];
        if (!entry) return;
        const { path } = entry;
        let read = this.pending.get(path);
        if (!read) {
          if (this.pending.size >= VOLUME_WORKER_LIMIT) continue;
          read = readPath(path)
            .catch(() => undefined)
            .finally(() => {
              this.pending.delete(path);
            });
          this.pending.set(path, read);
        }
        const result = await read;
        results.set(path, result);
      }
    };
    // A stalled mount cannot hide healthy volumes or enqueue a second read of itself.
    let expired = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.all(
          Array.from({ length: Math.min(ordered.length, VOLUME_WORKER_LIMIT) }, readNext),
        ),
        new Promise<void>((resolve) => {
          timeout = setTimeout(resolve, DISK_READ_BUDGET_MS);
          timeout.unref();
        }),
      ]);
    } finally {
      expired = true;
      if (timeout) clearTimeout(timeout);
    }
    const volumes = new Map<bigint, VolumeSpace>();
    let incomplete = false;
    for (const { path, location } of ordered) {
      const result = results.get(path);
      if (result === undefined) incomplete = true;
      else if (result && !volumes.has(result.device))
        volumes.set(result.device, { ...result, location });
    }
    return { incomplete: incomplete || !volumes.size, volumes: [...volumes.values()] };
  }
}
