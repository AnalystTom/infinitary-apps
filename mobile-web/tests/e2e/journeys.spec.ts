import { expect, test } from "@playwright/test";
import { change, decisionCard, readWorld, seed, takeDown, TEST_PORT, workingTask } from "./world.ts";

test.beforeEach(() => seed());

test("a new visitor with nothing waiting sees the empty states", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Waiting on you" })).toBeVisible();
  await expect(page.getByText("Nothing waits on you.")).toBeVisible();
  await expect(page.getByText("Say what you want done.")).toBeVisible();
  await page.getByRole("link", { name: "Tasks" }).click();
  await expect(page.getByText("No tasks yet.")).toBeVisible();
  await page.getByRole("link", { name: "Activity" }).click();
  await expect(page.getByText("Nothing has happened yet.")).toBeVisible();
});

test("answering a decision card sends the button, the answer and the card's version", async ({ page }) => {
  seed({ cards: [decisionCard] });
  await page.goto("/");
  await expect(page.getByRole("link", { name: /Home\s*1/ })).toBeVisible();
  await page.getByRole("link", { name: /Ship the pricing page today\?/ }).click();
  await expect(page.getByText("The pricing page passes its checks.")).toBeVisible();
  await page.getByLabel("eu").check();
  await page.getByRole("button", { name: "Ship it" }).click();
  await expect(page.getByText("Nothing waits on you.")).toBeVisible();
  await expect(page.getByText("You chose")).toContainText("Ship it");
  expect(readWorld().pressed).toEqual([{ card: "card-deploy", action: "ship", version: "offer-7", answers: ["region=eu"] }]);
});

test("a reply on a card lands in its thread and stays after reload", async ({ page }) => {
  seed({ cards: [decisionCard] });
  await page.goto("/#/card/card-deploy");
  await page.getByLabel("Reply on this card").fill("Can the hero image be smaller?");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("Can the hero image be smaller?")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Can the hero image be smaller?")).toBeVisible();
});

test("a message to the first mate shows its reply and survives reload", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Message your first mate").fill("Plan the launch email");
  await page.getByLabel("Message your first mate").press("Enter");
  await expect(page.locator(".bubble.you")).toHaveText("Plan the launch email");
  await expect(page.locator(".bubble.mate")).toHaveText("On it: Plan the launch email");
  await expect(page.getByLabel("Message your first mate")).toHaveValue("");
  await page.reload();
  await expect(page.locator(".bubble.mate")).toHaveText("On it: Plan the launch email");
  await page.getByLabel("Message your first mate").fill("Then the landing page");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.locator(".bubble.you").first()).toHaveText("Then the landing page");
  await expect(page.locator(".bubble.you").nth(1)).toHaveText("Plan the launch email");
});

test("tasks group by lane, and a working task can be steered and stopped", async ({ page }) => {
  seed({
    tasks: [
      workingTask,
      { ...workingTask, key: "WEB-4", title: "Write the FAQ", lane: "backlog", activity: "", crew: [] },
    ],
  });
  await page.goto("/#/tasks");
  await expect(page.getByRole("heading", { name: /Working/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Backlog/ })).toBeVisible();
  await page.getByRole("link", { name: /Build the pricing page/ }).click();
  await expect(page.getByText("A pricing page with three plans.")).toBeVisible();
  await expect(page.getByText("Ran the checks")).toBeVisible();
  await page.getByLabel("Steer the crewmate").fill("Use annual prices");
  await page.getByRole("button", { name: "Steer" }).click();
  await expect(page.getByText("Use annual prices")).toBeVisible();
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByRole("button", { name: "Queue" })).toBeVisible();
  expect(readWorld().tasks.find((task) => task.key === "WEB-3")?.lane).toBe("backlog");
});

test("a new card from bigmachine1 appears without a reload", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Nothing waits on you.")).toBeVisible();
  await expect(page.getByRole("status", { name: "Connection: Live" })).toBeVisible();
  change((world) => world.cards.push(decisionCard));
  await expect(page.getByRole("link", { name: /Ship the pricing page today\?/ })).toBeVisible({ timeout: 10_000 });
});

test("when Infinitary is down the page says so and recovers on Try again", async ({ page }) => {
  takeDown(true);
  await page.goto("/");
  await expect(page.getByRole("alert").first()).toContainText("Infinitary is not running here");
  takeDown(false);
  change((world) => world.cards.push(decisionCard));
  await page.getByRole("button", { name: "Try again" }).first().click();
  await expect(page.getByRole("link", { name: /Ship the pricing page today\?/ })).toBeVisible();
});

test("activity lists what happened, newest first, linking tasks", async ({ page }) => {
  seed({
    tasks: [workingTask],
    activity: [
      { when: "2026-12-01T10:00:00.000Z", kind: "info", text: "Planned the pricing page", task: "WEB-3" },
      { when: "2026-12-01T11:00:00.000Z", kind: "ok", text: "Checks passed", task: "WEB-3" },
    ],
  });
  await page.goto("/#/activity");
  const lines = page.locator(".activity .line");
  await expect(lines.first()).toContainText("Checks passed");
  await expect(lines.nth(1)).toContainText("Planned the pricing page");
  await lines.first().getByRole("link", { name: "WEB-3" }).click();
  await expect(page.getByRole("heading", { name: "Build the pricing page" })).toBeVisible();
});

test("activity reaches the newest line even when the feed is long", async ({ page }) => {
  const lines = Array.from({ length: 200 }, (_, index) => ({
    when: new Date(Date.UTC(2026, 11, 1, 0, index)).toISOString(),
    kind: "info",
    text: `Line ${index + 1}`,
    task: "",
  }));
  seed({ activity: lines });
  await page.goto("/#/activity");
  await expect(page.locator(".activity .line").first()).toContainText("Line 200");
  await expect(page.locator(".activity .line")).toHaveCount(200);
});

test("someone outside the owner's Tailscale login is refused", async ({ playwright }) => {
  const stranger = await playwright.request.newContext({
    baseURL: `http://127.0.0.1:${TEST_PORT}`,
    extraHTTPHeaders: { "tailscale-user-login": "someone@else.com" },
  });
  const anonymous = await playwright.request.newContext({ baseURL: `http://127.0.0.1:${TEST_PORT}`, extraHTTPHeaders: {} });
  for (const context of [stranger, anonymous]) {
    expect((await context.get("/")).status()).toBe(403);
    expect((await context.get("/api/cards")).status()).toBe(403);
    expect((await context.post("/api/say", { data: { text: "hi" } })).status()).toBe(403);
  }
  expect(readWorld().rounds).toEqual([]);
  await stranger.dispose();
  await anonymous.dispose();
});

test("requests that try to smuggle flags are refused before reaching Infinitary", async ({ request }) => {
  expect((await request.get("/api/cards/--help")).status()).toBe(404);
  expect((await request.post("/api/tasks/WEB-3/delete", { data: {} })).status()).toBe(400);
  expect((await request.post("/api/say", { data: { text: "hi", card: "--json" } })).status()).toBe(400);
  expect((await request.get("/api/tasks?lane=--full")).status()).toBe(400);
});
