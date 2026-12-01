import type { AttachmentRef } from "@shared/attachments";
import { ridingAndMore } from "@shared/pictureSets";
import { attachmentPath } from "../attachments";
import type { CrewMachines } from "../placed/crewMachines";
import { LOCAL_MACHINE_ID } from "../session/session";
import { sha256OfFile } from "../tasks/handoverFiles";
import type { HandedPicture } from "./handedPictures";

/**
 * The one split of a message's pictures for a crewmate (`docs/task-capture.md`,
 * "Pictures stay with the task"): `ridingAndMore` gives the first `TURN_IMAGES_MAX`
 * to ride with the words, and each one past them is delivered into the task's
 * hand-over folder on the computer it runs on and named there by its path. A steer
 * splits through `splitSteerPictures`; a crewmate's brief splits the same way and
 * also delivers a copy of each riding picture it read (`CrewBrief.briefPictures`).
 */

/** What the split reads of the task's computer. */
export type PictureHandoverHost = {
  /** False when the task runs on a computer that cannot take files into its hand-over folder. */
  receives: boolean;
  /** Delivers the file at `path`, verified against `sha256`, and answers its path there. */
  deliver(path: string, name: string, sha256: string): Promise<string>;
};

/**
 * The hand-over folder of a task on `machine`: this computer's always takes files; another
 * takes them only when its build receives files sent from here.
 */
export function handoverHost(
  machine: string,
  machines: CrewMachines | undefined,
  deliver: PictureHandoverHost["deliver"],
): PictureHandoverHost {
  return {
    receives:
      machine === LOCAL_MACHINE_ID ||
      Boolean(machines?.sourceFile && machines.takesHandover?.(machine)),
    deliver,
  };
}

/** The words a task whose computer cannot take its pictures refuses them with, before anything is sent. */
// i18n-exempt: thrown as an Error, as the brief's refusal always was
export const HANDOVER_UPDATE_REFUSAL =
  "Update Infinitary on the work computer before it can receive this message’s attachments.";

/** The same refusal for a message refused whole, before any of it is recorded or sent. */
// i18n-exempt: thrown as an Error, as the brief's refusal always was
export const HANDOVER_UPDATE_REFUSED = `${HANDOVER_UPDATE_REFUSAL} Nothing was sent.`;

/**
 * Delivers one kept picture into the task's folder, answering its path there, or
 * undefined when its copy is gone or changed since its message kept it. The delivered
 * copy is verified against that same digest, so a name never stands for other bytes.
 */
export async function handOverPicture(
  host: PictureHandoverHost,
  ref: AttachmentRef,
): Promise<HandedPicture | undefined> {
  const intact = (await sha256OfFile(attachmentPath(ref)).catch(() => undefined)) === ref.sha256;
  return intact ? handOverRead(host, ref) : undefined;
}

/**
 * Delivers a picture whose copy its caller has just read and checked, as `loadImages` does; the
 * delivery itself verifies the copy against the digest its message recorded (`deliver`).
 */
export async function handOverRead(
  host: PictureHandoverHost,
  ref: AttachmentRef,
): Promise<HandedPicture> {
  return { name: ref.name, path: await host.deliver(attachmentPath(ref), ref.name, ref.sha256) };
}

/** A steer's pictures, split: those that ride with its words, and the rest as delivered. */
export type SteerPictures = { riding: AttachmentRef[]; handed: HandedPicture[] };

/**
 * A steer's pictures, split: those that ride with its words, and the rest
 * delivered into the task's folder and named. A set that fits one model
 * request moves nothing.
 */
export async function splitSteerPictures(
  host: PictureHandoverHost,
  refs: readonly AttachmentRef[],
): Promise<SteerPictures> {
  const { riding, more } = ridingAndMore(refs);
  if (more.length === 0) return { riding, handed: [] };
  if (!host.receives) throw new Error(HANDOVER_UPDATE_REFUSED);
  const handed: HandedPicture[] = [];
  for (const ref of more) {
    const named = await handOverPicture(host, ref);
    if (!named)
      throw new Error(
        `The picture "${ref.name}" is not available (the saved copy changed or is missing).`,
      );
    handed.push(named);
  }
  return { riding, handed };
}
