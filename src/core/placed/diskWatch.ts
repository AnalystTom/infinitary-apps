import type { DiskReceipt, DiskResources } from "@shared/diskResources";
import { DiskDiagnosis, type DiskProcesses } from "./diskDiagnosis";
import type { DiskTaskFolders } from "./diskFolders";
import { DiskRates } from "./diskRates";
import { type DiskPath, DiskVolumeReader, type VolumeRead, type VolumeSpace } from "./diskVolumes";

export type DiskWatchOptions = {
  roots: readonly DiskPath[];
  tasks: () => readonly DiskTaskFolders[];
};

/** One computer's disk history; volume identities are scoped to this sampler lifetime. */
export class DiskWatch {
  private nextId = 0;
  private readonly volumes = new Map<bigint, { id: number; rates: DiskRates }>();
  private readonly diagnosis = new DiskDiagnosis();
  private readonly reader = new DiskVolumeReader();
  private readonly qualifying = new Map<
    bigint,
    {
      start: VolumeSpace;
      state: "low" | "filling";
      rate: number;
      sentAt?: number;
      delivered?: boolean;
    }
  >();

  constructor(private readonly options: DiskWatchOptions) {}

  space(tasks: readonly DiskTaskFolders[]): Promise<VolumeRead> {
    return this.reader.read([
      ...this.options.roots,
      ...tasks.flatMap(({ taskId, root, temp, evidence, work }) => {
        const path = (
          path: string,
          root: "task" | "temp" | "evidence" | "working-copy",
        ): DiskPath => ({ path, location: { kind: "task-root", taskId, root } });
        return [
          path(root, "task"),
          path(temp, "temp"),
          path(evidence, "evidence"),
          ...(work ? [path(work, "working-copy")] : []),
        ];
      }),
    ]);
  }

  acknowledge({ through, volumes }: DiskReceipt): void {
    const received = new Set(volumes);
    for (const [device, episode] of this.qualifying) {
      const volume = this.volumes.get(device);
      if (
        volume &&
        received.has(volume.id) &&
        episode.sentAt !== undefined &&
        episode.sentAt <= through
      )
        episode.delivered = true;
    }
  }

  observe(
    space: VolumeRead,
    tasks: readonly DiskTaskFolders[],
    at: number,
    sequence: number,
    processes: DiskProcesses,
  ): DiskResources {
    const falling = new Map<bigint, number>();
    const present = new Set(space.volumes.map(({ device }) => device));
    for (const device of this.volumes.keys()) {
      const episode = this.qualifying.get(device);
      if (!present.has(device) && !space.incomplete && (!episode || episode.delivered)) {
        this.volumes.delete(device);
        this.qualifying.delete(device);
      }
    }
    const reading = space.volumes.map((space) => {
      const { device, freeBytes, totalBytes, location, volumeIdentity } = space;
      let volume = this.volumes.get(device);
      if (!volume) {
        volume = { id: ++this.nextId, rates: new DiskRates() };
        this.volumes.set(device, volume);
      }
      const { state, fallBytesPerMinute, needsBaseline } = volume.rates.observe({
        at,
        freeBytes,
      });
      let episode = this.qualifying.get(device);
      if (episode?.delivered && state === "normal") {
        this.qualifying.delete(device);
        episode = undefined;
      }
      if (!episode && (state === "filling" || state === "low")) {
        episode = { start: space, state, rate: fallBytesPerMinute };
        this.qualifying.set(device, episode);
      }
      if (episode && (fallBytesPerMinute > 0 || (!episode.delivered && episode.rate > 0)))
        falling.set(device, fallBytesPerMinute || episode.rate);
      return {
        device,
        id: volume.id,
        state,
        freeBytes,
        totalBytes,
        location,
        volumeIdentity,
        needsBaseline,
        episode,
      };
    });
    for (const [device, episode] of this.qualifying) {
      const volume = this.volumes.get(device);
      if (!volume || present.has(device) || episode.delivered) continue;
      const { freeBytes, totalBytes, location, volumeIdentity } = episode.start;
      reading.push({
        device,
        id: volume.id,
        state: "unknown" as const,
        freeBytes,
        totalBytes,
        location,
        volumeIdentity,
        needsBaseline: false,
        episode,
      });
    }
    this.diagnosis.sample(at, falling, tasks, processes);
    return {
      incomplete: space.incomplete,
      volumes: reading.map(({ device, needsBaseline, episode, ...volume }) => {
        const { ready, growth } = this.diagnosis.read(device, at);
        const diagnosing = needsBaseline || !ready;
        if (episode && !diagnosing) episode.sentAt ??= sequence;
        return {
          ...volume,
          ...(episode && !episode.delivered
            ? { qualifying: { state: episode.state, freeBytes: episode.start.freeBytes } }
            : {}),
          diagnosing,
          growth,
        };
      }),
    };
  }
}
