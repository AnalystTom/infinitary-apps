import { clearTimeout, setTimeout } from "node:timers";
import type { DiskResources } from "@shared/diskResources";
import { DiskDiagnosis, type DiskProcesses } from "./diskDiagnosis";
import type { DiskTaskFolders } from "./diskFolders";
import { DiskRates } from "./diskRates";
import { readDiskVolumes, type VolumeRead } from "./diskVolumes";

const DISK_READ_BUDGET_MS = 150;

export type DiskWatchOptions = {
  roots: readonly string[];
  tasks: () => readonly DiskTaskFolders[];
};

/** One computer's disk history; volume identities are scoped to this sampler lifetime. */
export class DiskWatch {
  private nextId = 0;
  private readonly volumes = new Map<bigint, { id: number; rates: DiskRates }>();
  private readonly diagnosis = new DiskDiagnosis();
  private pending: Promise<VolumeRead> | undefined;

  constructor(private readonly options: DiskWatchOptions) {}

  async space(tasks: readonly DiskTaskFolders[]): Promise<VolumeRead | undefined> {
    // A stalled mount cannot multiply pending reads or delay this resource pull indefinitely.
    if (this.pending) return undefined;
    this.pending = readDiskVolumes([
      ...this.options.roots,
      ...tasks.flatMap((task) => [
        task.root,
        task.temp,
        task.evidence,
        ...(task.work ? [task.work] : []),
      ]),
    ]).finally(() => {
      this.pending = undefined;
    });
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.pending,
        new Promise<undefined>((resolve) => {
          timeout = setTimeout(resolve, DISK_READ_BUDGET_MS);
          timeout.unref();
        }),
      ]);
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  observe(
    space: VolumeRead,
    tasks: readonly DiskTaskFolders[],
    at: number,
    processes: DiskProcesses,
  ): DiskResources {
    const falling = new Map<bigint, number>();
    const present = new Set(space.volumes.map(({ device }) => device));
    for (const device of this.volumes.keys()) if (!present.has(device)) this.volumes.delete(device);
    const reading = space.volumes.map(({ device, freeBytes, totalBytes }) => {
      let volume = this.volumes.get(device);
      if (!volume) {
        volume = { id: ++this.nextId, rates: new DiskRates() };
        this.volumes.set(device, volume);
      }
      const { state, fallBytesPerMinute, needsBaseline } = volume.rates.observe({
        at,
        freeBytes,
      });
      if (fallBytesPerMinute > 0) falling.set(device, fallBytesPerMinute);
      return { device, id: volume.id, state, freeBytes, totalBytes, needsBaseline };
    });
    this.diagnosis.sample(at, falling, tasks, processes);
    return {
      incomplete: space.incomplete,
      volumes: reading.map(({ device, needsBaseline, ...volume }) => {
        const { ready, growth } = this.diagnosis.read(device, at);
        return { ...volume, diagnosing: needsBaseline || !ready, growth };
      }),
    };
  }
}
