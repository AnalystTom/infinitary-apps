/** A picture delivered into a task's hand-over folder, by its name and its path there (`pictureHandover.ts`). */
export type HandedPicture = { name: string; path: string };

/**
 * The lines under a steer's words naming the pictures that did not ride
 * with it. Served to a model, so English.
 */
export function handedPicturesLines(handed: readonly HandedPicture[]): string {
  if (handed.length === 0) return "";
  // i18n-exempt: served to a model, never shown to a person
  const more = handed.length === 1 ? "1 more picture" : `${handed.length} more pictures`;
  return [
    `This message carries ${more} than ride with it. A copy of each is in your hand-over folder; open it by its path:`,
    ...handed.map((picture) => `- ${picture.name}: ${picture.path}`),
  ].join("\n");
}

/**
 * The line under a steer's words while its pictures past those that ride have not reached the
 * hand-over folder: what stays true if they never do. Served to a model, so English.
 */
export function pendingPicturesLine(count: number): string {
  // i18n-exempt: served to a model, never shown to a person
  return `This message carried ${count === 1 ? "1 more picture" : `${count} more pictures`} than ride with it; they did not reach your hand-over folder. Ask for them if you need them.`;
}

/**
 * The line under the captain's words in the first mate's copy of a message
 * that carried more pictures than ride with it. The first mate has no file
 * reads, and a crewmate started or steered from the message gets every
 * picture (`pictureHandover.ts`), so this line is the rule's one home in what
 * the first mate is served; the vocative keeps it harmless when it rides on
 * into a crewmate's brief. Served to a model, so English.
 */
export function morePicturesFirstmateHint(more: number): string {
  // i18n-exempt: served to a model, never shown to a person
  const pictures = more === 1 ? "1 more picture" : `${more} more pictures`;
  return `[First mate: ${pictures} came with this message than reached you. If the ask needs them, start or steer a crewmate from this message; it gets every picture. Do not ask for them again.]`;
}

/** The same line under a choice's pictures, which no crewmate is started or steered from. */
export function morePicturesOnChoiceHint(more: number): string {
  // i18n-exempt: served to a model, never shown to a person
  const pictures = more === 1 ? "1 more picture" : `${more} more pictures`;
  return `[First mate: ${pictures} came with this choice than reached you; the card's record keeps every one.]`;
}
