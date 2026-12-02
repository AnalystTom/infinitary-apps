import { chromium, devices } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const base = process.argv[2] ?? "https://bigmachine1.tail3c0431.ts.net:10020";
const out = process.argv[3] ?? "screenshots";
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({ ...devices["Pixel 7"], colorScheme: "dark" });
const page = await context.newPage();

async function shoot(name: string, hash: string, ready: string) {
  await page.goto(`${base}/${hash}`);
  await page.getByText(ready).first().waitFor({ timeout: 120_000 });
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page.screenshot({ path: join(out, `${name}.png`) });
  console.log(join(out, `${name}.png`));
}

await shoot("home", "", "Your first mate");
await page.locator(".bubble, .empty").first().waitFor({ timeout: 120_000 });
await page.screenshot({ path: join(out, "home.png") });
await shoot("tasks", "#/tasks", "Working");
const firstTask = await page.locator(".tasks .row").first().getAttribute("href");
if (firstTask) await shoot("task", firstTask, "Goal");
await shoot("activity", "#/activity", "ago");
await browser.close();
