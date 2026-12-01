import type { AttachmentRef } from "@shared/attachments";
import { ridingAndMore } from "@shared/pictureSets";
import { attachmentPath } from "../attachments";
import type { CrewMachines } from "../placed/crewMachines";
import { LOCAL_MACHINE_ID } from "../session/session";
import { sha256OfFile } from "../tasks/handoverFiles";
import type { HandedPicture } from "./handedPictures";

/**
 * The one split of a message's pictures for a crewmate (`docs/task-capture.md`,
 * "Pictures stay with the task"): the first `TURN_IMAGES_MAX` ride with the
 * words, and each one past them is delivered into the task's hand-over folder
 * on the computer it runs on and named there by its path. A crewmate's brief
 * and every steer take their pictures through it.
 */

/** What the split reads of the task's computer. */
export type PictureHandoverHost = {
  /** False when the task runs on a computer that cannot take files into its hand-over folder. */
  receives: boolean;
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
 * Delivers one kept picture into the task's folder, answering its path there.
 * A copy that changed since its message kept it is refused, as a riding
 * picture's read refuses it, so a name never stands for other bytes.
 */
export async function handOverPicture(
  host: PictureHandoverHost,
  ref: AttachmentRef,
): Promise<HandedPicture> {
  if (!(await copyIntact(ref)))
    throw new Error(
      `The picture "${ref.name}" is not available (the saved copy changed or is missing).`,
    );
  return { name: ref.name, path: await host.deliver(attachmentPath(ref), ref.name, ref.sha256) };
}

/** Whether a kept picture's copy is still there with the bytes its message kept. */
export async function copyIntact(ref: AttachmentRef): Promise<boolean> {
  return (await sha256OfFile(attachmentPath(ref)).catch(() => undefined)) === ref.sha256;
}

/**
 * A steer's pictures, split: those that ride with its words, and the rest
 * delivered into the task's folder and named. A set that fits one model
 * request moves nothing.
 */
export async function splitSteerPictures(
  host: PictureHandoverHost,
  refs: readonly AttachmentRef[],
): Promise<{ riding: AttachmentRef[]; handed: HandedPicture[] }> {
  const { riding, more } = ridingAndMore(refs);
  if (more.length === 0) return { riding, handed: [] };
  if (!host.receives) throw new Error(HANDOVER_UPDATE_REFUSED);
  const handed: HandedPicture[] = [];
  for (const ref of more) handed.push(await handOverPicture(host, ref));
  return { riding, handed };
}
