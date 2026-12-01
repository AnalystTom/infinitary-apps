import { CONNECTION_MAX_FRAME_BYTES } from "@shared/connection";

/**
 * A request too long for one frame, sent as several (docs/connection.md,
 * "A request longer than a frame"): a view whose home lists
 * `message-picture-sets` sends each long string of the request first, in a
 * `stage` frame of its own, then the request with a `{ "$staged": key }` in
 * each one's place, and the home puts them back before it reads the request.
 * A message's whole set of pictures and its four pasted files then go behind
 * one Send, each frame within `CONNECTION_MAX_FRAME_BYTES`.
 */

/** A request longer than this goes as several frames, so its own frame keeps room to spare. */
export const STAGE_ABOVE_BYTES = CONNECTION_MAX_FRAME_BYTES / 2;

/** A string at least this long goes in a frame of its own: a picture's data or a pasted file's text. */
export const STAGED_TEXT_MIN_BYTES = 1024 * 1024;

/**
 * What one connection's home keeps of strings sent ahead and not yet read
 * back into a request, in UTF-8 bytes and in count: twice a frame, more than
 * one request's longest strings.
 */
export const STAGED_MAX_BYTES = 2 * CONNECTION_MAX_FRAME_BYTES;
export const STAGED_MAX = 64;

/** The `stage` frame a view sends ahead of its request. */
export type StageFrame = { t: "stage"; key: string; text: string };

type Placeholder = { $staged: string };

function placeholderKey(value: unknown): string | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const keys = Object.keys(value);
  const key = (value as Partial<Placeholder>).$staged;
  return keys.length === 1 && typeof key === "string" ? key : undefined;
}

/**
 * The request's arguments with each long string taken out, and the strings
 * taken in order, each under a key `keyOf` gives.
 */
export function stagedArgs(
  args: unknown,
  keyOf: (index: number) => string,
): { args: unknown; staged: StageFrame[] } {
  const staged: StageFrame[] = [];
  const walk = (value: unknown): unknown => {
    if (typeof value === "string") {
      if (Buffer.byteLength(value, "utf8") < STAGED_TEXT_MIN_BYTES) return value;
      const key = keyOf(staged.length);
      staged.push({ t: "stage", key, text: value });
      return { $staged: key } satisfies Placeholder;
    }
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === "object")
      return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, walk(item)]));
    return value;
  };
  return { args: walk(args), staged };
}

/** The words a request is refused with when a string sent ahead of it never reached the home. */
// i18n-exempt: a connection refusal, as every other refusal the home answers is English
export const STAGED_MISSING =
  "Part of this request did not reach the first mate, so nothing was sent. Send it again.";

/** One connection's strings sent ahead, until the request that names them reads them back. */
export class StagedTexts {
  private readonly held = new Map<string, string>();
  private bytes = 0;

  /** Keeps a string sent ahead; one past what a connection keeps is dropped, and its request refused. */
  hold(frame: StageFrame): void {
    const bytes = Buffer.byteLength(frame.text, "utf8");
    this.drop(frame.key);
    if (this.held.size >= STAGED_MAX || this.bytes + bytes > STAGED_MAX_BYTES) return;
    this.held.set(frame.key, frame.text);
    this.bytes += bytes;
  }

  /**
   * The request's arguments with each string sent ahead back in its place,
   * each read once. Throws `STAGED_MISSING` when one never arrived, and
   * forgets what this connection held: a view sends a request's strings and
   * the request together, so what is left belongs to no later request.
   */
  restore(args: unknown): unknown {
    const walk = (value: unknown): unknown => {
      const key = placeholderKey(value);
      if (key !== undefined) {
        const text = this.held.get(key);
        if (text === undefined) {
          this.held.clear();
          this.bytes = 0;
          throw new Error(STAGED_MISSING);
        }
        this.drop(key);
        return text;
      }
      if (Array.isArray(value)) return value.map(walk);
      if (value && typeof value === "object")
        return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, walk(item)]));
      return value;
    };
    return walk(args);
  }

  private drop(key: string): void {
    const text = this.held.get(key);
    if (text === undefined) return;
    this.held.delete(key);
    this.bytes -= Buffer.byteLength(text, "utf8");
  }
}
