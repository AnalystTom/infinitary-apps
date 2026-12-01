import { browserCommand } from "../browser/commandWords";

/**
 * A browser stopped on the computer that runs a task whose open the limit
 * refused (docs/task-browser.md, "What a crewmate has"), in its crewmate's
 * words. Served only to the crewmate, so it stays English.
 */
export function browserSlotFreeWords(): string {
  return `A task browser stopped on the computer that runs this task, so there is room again for the browser your earlier ${browserCommand("open <url>")} was refused at the limit. If you still need it, run that same open again, with the address and every option you gave it, such as --start and --within; another task may take the room first, and then a refused open wakes you again at the next stop. If you no longer need it, carry on without it.`;
}
