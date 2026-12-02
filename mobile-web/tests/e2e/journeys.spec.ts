import { expect, type Page, test } from "@playwright/test";
import { change, decisionCard, readWorld, seed, takeDown, TEST_PORT, workingTask } from "./world.ts";

const mine = (page: Page) => page.locator(".message.mine .bubble");
const theirs = (page: Page) => page.locator(".message.theirs .bubble:not(.typing)");
const composer = (page: Page, label = "Message your first mate") => page.getByLabel(label);

test.beforeEach(() => seed());

test("a new visitor with nothing yet sees the empty states", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "First mate" })).toBeVisible();
  await expect(page.getByText("Say what you want done")).toBeVisible();
  await page.getByRole("link", { name: "Cards" }).click();
  await expect(page.getByText("Nothing waits on you.")).toBeVisible();
  await page.getByRole("link", { name: "Tasks" }).click();
  await expect(page.getByText("No tasks yet")).toBeVisible();
  await page.getByRole("link", { name: "Activity" }).click();
  await expect(page.getByText("Nothing has happened yet")).toBeVisible();
});

test("a message shows at once, clears the box, and the reply lands below it", async ({ page }) => {
  seed({ sayDelayMs: 1_500 });
  await page.goto("/");
  await composer(page).fill("Plan the launch email");
  await composer(page).press("Enter");
  await expect(composer(page)).toHaveValue("");
  await expect(page.locator(".message.mine.pending")).toContainText("Plan the launch email");
  await expect(page.getByText("Sending…")).toBeVisible();
  await expect(theirs(page)).toHaveText("On it: Plan the launch email");
  await expect(page.locator(".message.mine.pending")).toHaveCount(0);
});

test("the conversation reads oldest to newest and survives reload", async ({ page }) => {
  await page.goto("/");
  await composer(page).fill("Plan the launch email");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(theirs(page)).toHaveText("On it: Plan the launch email");
  await composer(page).fill("Then the landing page");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(theirs(page)).toHaveCount(2);
  await page.reload();
  await expect(mine(page)).toHaveText(["Plan the launch email", "Then the landing page"]);
  await expect(theirs(page).last()).toHaveText("On it: Then the landing page");
  await expect(page.getByText("Today")).toBeVisible();
});

test("a reply's bold words and bullet list render as formatting", async ({ page }) => {
  seed({
    rounds: [
      {
        id: "m-1",
        at: Date.now(),
        kind: "message",
        you: "What are my options?",
        reply: { text: "Two choices:\n- **Ship now:** it goes live today.\n- **Hold:** it waits for review." },
      },
    ],
  });
  await page.goto("/");
  const reply = theirs(page);
  await expect(reply.locator("li")).toHaveCount(2);
  await expect(reply.locator("strong").first()).toHaveText("Ship now:");
  await expect(reply).not.toContainText("**");
});

test("a waiting card shows on the tab and banner, and answering it sends the button, answer and version", async ({ page }) => {
  seed({ cards: [decisionCard] });
  await page.goto("/");
  await expect(page.locator(".dot-badge")).toHaveText("1");
  await page.getByRole("link", { name: /1 card waits on you/ }).click();
  await page.getByRole("link", { name: /Ship the pricing page today\?/ }).click();
  await expect(page.getByText("The pricing page passes its checks.")).toBeVisible();
  await page.getByLabel("eu").check();
  await page.getByRole("button", { name: "Ship it" }).click();
  await expect(page.getByText("Nothing waits on you.")).toBeVisible();
  expect(readWorld().pressed).toEqual([{ card: "card-deploy", action: "ship", version: "offer-7", answers: ["region=eu"] }]);
  await page.getByRole("link", { name: "Chat" }).click();
  await expect(page.locator(".system")).toContainText("You chose Ship it");
  await expect(page.locator(".dot-badge")).toHaveCount(0);
});

test("a reply on a card lands in its thread and stays after reload", async ({ page }) => {
  seed({ cards: [decisionCard] });
  await page.goto("/#/card/card-deploy");
  await composer(page, "Reply on this card").fill("Can the hero image be smaller?");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(mine(page)).toHaveText("Can the hero image be smaller?");
  await page.reload();
  await expect(mine(page)).toHaveText("Can the hero image be smaller?");
  await page.getByRole("link", { name: "Back" }).click();
  await expect(page.getByRole("heading", { name: "Waiting on you" })).toBeVisible();
});

test("task lanes filter the list, and a working task can be steered and stopped", async ({ page }) => {
  seed({
    tasks: [workingTask, { ...workingTask, key: "WEB-4", title: "Write the FAQ", lane: "backlog", activity: "", crew: [] }],
  });
  await page.goto("/#/tasks");
  await expect(page.getByRole("link", { name: /Working\s*1/ })).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("Write the FAQ")).toHaveCount(0);
  await page.getByRole("link", { name: /Backlog\s*1/ }).click();
  await expect(page.getByText("Write the FAQ")).toBeVisible();
  await page.getByRole("link", { name: /Working\s*1/ }).click();
  await page.getByRole("link", { name: /Build the pricing page/ }).click();
  await expect(page.getByText("A pricing page with three plans.")).toBeVisible();
  await expect(page.getByText("Ran the checks")).toBeVisible();
  await composer(page, "Steer the crewmate").fill("Use annual prices");
  await page.getByRole("button", { name: "Steer" }).click();
  await expect(page.getByText("Use annual prices")).toBeVisible();
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByRole("button", { name: "Queue" })).toBeVisible();
  expect(readWorld().tasks.find((task) => task.key === "WEB-3")?.lane).toBe("backlog");
});

test("a new card from bigmachine1 appears without a reload", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("status", { name: "Connection: Live" })).toBeVisible();
  change((world) => world.cards.push(decisionCard));
  await expect(page.getByRole("link", { name: /1 card waits on you/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.locator(".dot-badge")).toHaveText("1");
});

test("when Infinitary is down the page says so and recovers on Try again", async ({ page }) => {
  takeDown(true);
  await page.goto("/#/cards");
  await expect(page.getByRole("alert").first()).toContainText("Infinitary is not running here");
  takeDown(false);
  change((world) => world.cards.push(decisionCard));
  await page.getByRole("button", { name: "Try again" }).first().click();
  await expect(page.getByRole("link", { name: /Ship the pricing page today\?/ })).toBeVisible();
});

test("a message that fails to send says so and keeps the words", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Say what you want done")).toBeVisible();
  takeDown(true);
  await composer(page).fill("Do not lose this");
  await composer(page).press("Enter");
  await expect(page.getByRole("alert")).toContainText("Not sent");
  await expect(composer(page)).toHaveValue("Do not lose this");
  takeDown(false);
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
  const events = page.locator(".timeline .event");
  await expect(events.first()).toContainText("Checks passed");
  await expect(events.nth(1)).toContainText("Planned the pricing page");
  await events.first().getByRole("link", { name: "WEB-3" }).click();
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
  await expect(page.locator(".timeline .event").first()).toContainText("Line 200");
  await expect(page.locator(".timeline .event")).toHaveCount(200);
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
