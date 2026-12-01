import { stat, statfs } from "node:fs/promises";
import { clearTimeout, setTimeout } from "node:timers";
import type { DiskLocation } from "@shared/diskResources";

export type VolumeSpace = {
  device: bigint;
  freeBytes: number;
  totalBytes: number;
  location: DiskLocation;
};
export type VolumeRead = { volumes: VolumeSpace[]; incomplete: boolean };
export type DiskPath = { path: string; location: DiskLocation };
const DISK_READ_BUDGET_MS = 150;

async function readPath(path: string): Promise<Omit<VolumeSpace, "location"> | null | undefined> {
  try {
    const meta = await stat(path, { bigint: true });
    const fs = await statfs(path, { bigint: true });
    const freeBytes = Number(fs.bavail * fs.bsize);
    const totalBytes = Number(fs.blocks * fs.bsize);
    if (
      Number.isSafeInteger(freeBytes) &&
      Number.isSafeInteger(totalBytes) &&
      freeBytes >= 0 &&
      totalBytes > 0 &&
      freeBytes <= totalBytes
    )
      return { device: meta.dev, freeBytes, totalBytes };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
  }
  return undefined;
}

export class DiskVolumeReader {
  private readonly pending = new Map<string, ReturnType<typeof readPath>>();

  async read(paths: readonly DiskPath[]): Promise<VolumeRead> {
    const results = new Map<string, Awaited<ReturnType<typeof readPath>>>();
    const unique = new Map<string, DiskPath>();
    for (const entry of paths) if (!unique.has(entry.path)) unique.set(entry.path, entry);
    const ordered = [...unique.values()];
    const reads = ordered.map(async ({ path }) => {
      let read = this.pending.get(path);
      if (!read) {
        read = readPath(path).finally(() => {
          this.pending.delete(path);
        });
        this.pending.set(path, read);
      }
      const result = await read;
      results.set(path, result);
    });
    // A stalled mount cannot hide healthy volumes or enqueue a second read of itself.
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.all(reads),
        new Promise<void>((resolve) => {
          timeout = setTimeout(resolve, DISK_READ_BUDGET_MS);
          timeout.unref();
        }),
      ]);
    } finally {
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
