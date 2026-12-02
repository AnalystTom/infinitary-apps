import { chromium, devices } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const base = process.argv[2] ?? "https://bigmachine1.tail3c0431.ts.net:10020";
const out = process.argv[3] ?? "screenshots";
const login = process.env.SCREENSHOT_LOGIN;
const scheme = process.env.SCREENSHOT_SCHEME === "light" ? "light" : "dark";
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({
  ...devices["Pixel 7"],
  colorScheme: scheme,
  ...(login ? { extraHTTPHeaders: { "tailscale-user-login": login } } : {}),
});
const page = await context.newPage();

async function shoot(name: string, hash: string, ready: string) {
  await page.goto(`${base}/${hash}`);
  await page.locator(ready).first().waitFor({ timeout: 120_000 });
  await page.waitForTimeout(400);
  const path = join(out, `${scheme}-${name}.png`);
  await page.screenshot({ path });
  console.log(path);
}

await shoot("chat", "", ".message, .empty");
await shoot("cards", "#/cards", ".tile, .empty");
const firstCard = await page.locator(".tile").first().getAttribute("href").catch(() => null);
if (firstCard) await shoot("card", firstCard, ".detail h2");
await shoot("tasks", "#/tasks", ".task-row, .empty");
const firstTask = await page.locator(".task-row").first().getAttribute("href").catch(() => null);
if (firstTask) await shoot("task", firstTask, ".detail h2");
await shoot("activity", "#/activity", ".event, .empty");
await browser.close();
