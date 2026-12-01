import { stat, statfs } from "node:fs/promises";

export type VolumeSpace = { device: bigint; freeBytes: number; totalBytes: number };
export type VolumeRead = { volumes: VolumeSpace[]; incomplete: boolean };

/** Paths identify volumes locally; no mount names or device numbers leave the computer. */
export async function readDiskVolumes(paths: readonly string[]): Promise<VolumeRead> {
  const volumes = new Map<bigint, VolumeSpace>();
  let incomplete = false;
  const devices = await Promise.all(
    [...new Set(paths)].map(async (path) => {
      try {
        return { path, device: (await stat(path, { bigint: true })).dev };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") incomplete = true;
        return undefined;
      }
    }),
  );
  const byDevice = new Map<bigint, string[]>();
  for (const entry of devices) {
    if (!entry) continue;
    const paths = byDevice.get(entry.device) ?? [];
    paths.push(entry.path);
    byDevice.set(entry.device, paths);
  }
  await Promise.all(
    [...byDevice].map(async ([device, paths]) => {
      for (const path of paths) {
        try {
          const fs = await statfs(path, { bigint: true });
          const freeBytes = Number(fs.bavail * fs.bsize);
          const totalBytes = Number(fs.blocks * fs.bsize);
          if (
            Number.isSafeInteger(freeBytes) &&
            Number.isSafeInteger(totalBytes) &&
            freeBytes >= 0 &&
            totalBytes > 0 &&
            freeBytes <= totalBytes
          ) {
            volumes.set(device, { device, freeBytes, totalBytes });
            return;
          }
        } catch {
          // Another path on this device can still give its reading.
        }
      }
      incomplete = true;
    }),
  );
  return { incomplete: incomplete || volumes.size === 0, volumes: [...volumes.values()] };
}
