import type { DiskReceipt, DiskResources } from "@shared/diskResources";
import type { ComputerResourcesView } from "@shared/resources";
import type { TypedWake } from "../orchestrator/wakes";

const WARNING = "disk-warning:";
const CLEAR = "disk-clear:";
const CLEAR_MS = 30 * 60_000;
const MAX_SAMPLE_GAP = 15_000;
const ONSET_DIAGNOSIS_LIMIT = 120_000;

type Warning = { id: string; since: number; quietSince?: number };
type Reading = { epoch: string; sequence: number; at: number };
export type DiskWarningVolume = DiskResources["volumes"][number];
const clearName = (id: string) => `${CLEAR}${id.slice(WARNING.length)}`;

/** The home tells one episode per computer, including across a restart. */
export class DiskWarning {
  private readonly open = new Map<string | null, Warning>();
  private readonly onset = new Map<
    string | null,
    { epoch: string; at: number; volumes: Map<number, DiskWarningVolume> }
  >();
  private readonly last = new Map<string | null, Reading>();

  constructor(
    private readonly options: {
      notify: (wake: TypedWake) => unknown;
      acknowledge?: (computerId: string | null, receipt: DiskReceipt) => void;
      activity: (fact: { label: string; filling: boolean }) => void;
      heard?: (prefix: string) => string[];
      now?: () => number;
      wallNow?: () => number;
    },
  ) {
    const ended = new Set(options.heard?.(CLEAR));
    for (const id of options.heard?.(WARNING) ?? []) {
      const match = /^disk-warning:(.+):(\d+)$/.exec(id);
      if (!match?.[1] || ended.has(clearName(id))) continue;
      const computerId = match[1] === "home" ? null : match[1];
      const since = Number(match[2]);
      if (
        Number.isSafeInteger(since) &&
        since < 8.64e15 &&
        (this.open.get(computerId)?.since ?? -1) < since
      )
        this.open.set(computerId, { id, since });
    }
  }

  observe(view: ComputerResourcesView): void {
    const at = (this.options.now ?? (() => performance.now()))();
    const seen = new Set<string | null>();
    for (const { computerId, label, reading } of view.computers) {
      seen.add(computerId);
      const open = this.open.get(computerId);
      const sample = reading.status === "fresh" ? reading.observation : undefined;
      if (!sample?.disk) {
        if (open) open.quietSince = undefined;
        continue;
      }
      const last = this.last.get(computerId);
      if (last?.epoch === sample.epoch && last.sequence >= sample.sequence) continue;
      if (open && (!last || last.epoch !== sample.epoch || at - last.at > MAX_SAMPLE_GAP))
        open.quietSince = undefined;
      this.last.set(computerId, { epoch: sample.epoch, sequence: sample.sequence, at });
      const pressure = sample.disk.volumes
        .map((volume) => (volume.qualifying ? { ...volume, ...volume.qualifying } : volume))
        .filter(({ state }) => state === "low" || state === "filling");
      const acknowledge = () => {
        const volumes = sample.disk?.volumes
          .filter((volume) => volume.qualifying && !volume.diagnosing)
          .map(({ id }) => id);
        if (volumes?.length)
          this.options.acknowledge?.(computerId, {
            epoch: sample.epoch,
            through: sample.sequence,
            volumes,
          });
      };
      if (!open) {
        let onset = this.onset.get(computerId);
        if (onset?.epoch !== sample.epoch) onset = undefined;
        if (!onset && pressure.length) {
          onset = {
            epoch: sample.epoch,
            at,
            volumes: new Map(pressure.map((volume) => [volume.id, volume])),
          };
          this.onset.set(computerId, onset);
        }
        if (onset) {
          const current = new Map(pressure.map((volume) => [volume.id, volume]));
          for (const [id, volume] of onset.volumes)
            onset.volumes.set(id, current.get(id) ?? { ...volume, growth: [] });
          const volumes = [...onset.volumes.values()];
          if (
            volumes.every(({ diagnosing }) => !diagnosing) ||
            at - onset.at >= ONSET_DIAGNOSIS_LIMIT
          ) {
            this.begin(
              computerId,
              label,
              volumes.map((volume) => (volume.diagnosing ? { ...volume, growth: [] } : volume)),
            );
            this.onset.delete(computerId);
            acknowledge();
          }
        }
        continue;
      }
      acknowledge();
      if (
        sample.disk.incomplete ||
        !sample.disk.volumes.length ||
        sample.disk.volumes.some(
          ({ state, qualifying }) => state !== "normal" || qualifying !== undefined,
        )
      ) {
        open.quietSince = undefined;
        continue;
      }
      open.quietSince ??= at;
      if (at - open.quietSince >= CLEAR_MS) {
        this.options.notify({
          once: clearName(open.id),
          facts: {
            kind: "disk-warning-ended",
            computerId,
            label,
            warningId: open.id,
          },
        });
        this.open.delete(computerId);
      }
    }
    for (const id of this.onset.keys()) if (!seen.has(id)) this.onset.delete(id);
    for (const id of this.last.keys()) if (!seen.has(id)) this.last.delete(id);
    for (const [id, warning] of this.open) if (!seen.has(id)) warning.quietSince = undefined;
  }

  private begin(computerId: string | null, label: string, volumes: DiskWarningVolume[]): void {
    const since = (this.options.wallNow ?? Date.now)();
    const id = `${WARNING}${computerId ?? "home"}:${since}`;
    const queued = this.options.notify({
      once: id,
      facts: {
        kind: "disk-filling",
        computerId,
        label,
        warningId: id,
        volumes: volumes.map(
          ({ id, freeBytes, totalBytes, state, growth, location, volumeIdentity }) => ({
            id,
            freeBytes,
            totalBytes,
            state,
            growth,
            ...(location ? { location } : {}),
            ...(volumeIdentity ? { volumeIdentity } : {}),
          }),
        ),
      },
    });
    this.open.set(computerId, { id, since });
    if (queued !== null)
      this.options.activity({ label, filling: volumes.some(({ state }) => state === "filling") });
  }
}
