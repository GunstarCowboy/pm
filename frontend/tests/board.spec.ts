import { expect, test } from "@playwright/test";
import { addCard, card, column, dragTo, registerUser } from "./helpers";

test.beforeEach(async ({ page }) => {
  await registerUser(page, "board");
});

test("creates boards and switches between them", async ({ page }) => {
  await page.getByRole("button", { name: "New board" }).click();
  const dialog = page.getByRole("dialog", { name: "New board" });
  await dialog.getByLabel("Board name").fill("Website relaunch");
  await dialog.getByLabel("Description").fill("Q1 marketing site");
  await dialog.getByRole("button", { name: "Create board" }).click();

  await expect(page.getByLabel("Board title")).toHaveValue("Website relaunch");
  await expect(page.getByLabel("Board description")).toHaveValue("Q1 marketing site");
  const nav = page.getByRole("navigation", { name: "Boards" });
  await nav.getByRole("button", { name: /My first board/ }).click();
  await expect(page.getByLabel("Board title")).toHaveValue("My first board");

  await page.reload();
  await expect(page.getByLabel("Board title")).toHaveValue("My first board");
});

test("renames the board and columns persistently", async ({ page }) => {
  await page.getByLabel("Board title").fill("Renamed board");
  await page.getByLabel("Board title").press("Enter");
  await expect(page.getByRole("navigation").getByText("Renamed board")).toBeVisible();

  const title = column(page, "Backlog").getByLabel("Column title");
  await title.fill("Queue");
  await title.press("Enter");
  await expect(column(page, "Queue")).toBeVisible();

  await page.reload();
  await expect(page.getByLabel("Board title")).toHaveValue("Renamed board");
  await expect(column(page, "Queue")).toBeVisible();
});

test("adds and deletes columns", async ({ page }) => {
  await page.getByRole("button", { name: "Add column" }).click();
  await page.getByLabel("New column title").fill("Blocked");
  await page.getByRole("button", { name: "Add column" }).click();
  await expect(column(page, "Blocked")).toBeVisible();

  page.once("dialog", (dialog) => dialog.accept());
  await column(page, "Discovery").hover();
  await page.getByRole("button", { name: "Delete column Discovery" }).click();
  await expect(column(page, "Discovery")).toHaveCount(0);

  await page.reload();
  await expect(page.locator('[data-testid^="column-"]')).toHaveCount(5);
  await expect(column(page, "Blocked")).toBeVisible();
});

test("edits card details in the card dialog and persists them", async ({ page }) => {
  await addCard(page, "Backlog", "Plan launch");
  await page.getByRole("button", { name: "Open Plan launch" }).click();
  const dialog = page.getByRole("dialog", { name: "Card: Plan launch" });
  await dialog.getByLabel("Card details").fill("Coordinate with marketing.");
  await dialog.getByLabel("Priority", { exact: true }).selectOption("urgent");
  await dialog.getByLabel("Due date").fill("2030-05-01");
  await dialog.getByLabel("Add label").fill("launch");
  await dialog.getByLabel("Add label").press("Enter");
  await expect(dialog.getByRole("button", { name: "Remove label launch" })).toBeVisible();
  await dialog.getByLabel("Write a comment").fill("Kickoff on Monday");
  await dialog.getByRole("button", { name: "Post comment" }).click();
  await expect(dialog.getByRole("listitem").filter({ hasText: "Kickoff on Monday" })).toBeVisible();
  await page.keyboard.press("Escape");

  const saved = card(page, "Plan launch");
  await expect(saved.getByText("urgent")).toBeVisible();
  await expect(saved.getByText("launch", { exact: true })).toBeVisible();
  await expect(saved.getByLabel("1 comments")).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: "Open Plan launch" }).click();
  const reopened = page.getByRole("dialog");
  await expect(reopened.getByLabel("Card details")).toHaveValue("Coordinate with marketing.");
  await expect(reopened.getByLabel("Priority", { exact: true })).toHaveValue("urgent");
  await expect(reopened.getByLabel("Due date")).toHaveValue("2030-05-01");
  await expect(reopened.getByText("Kickoff on Monday")).toBeVisible();
});

test("drags a card to another column and persists the move", async ({ page }) => {
  await addCard(page, "Backlog", "Drag me");
  await dragTo(page, card(page, "Drag me"), column(page, "Review"));
  await expect(column(page, "Review").getByText("Drag me")).toBeVisible();

  await page.reload();
  await expect(column(page, "Review").getByText("Drag me")).toBeVisible();
  await expect(column(page, "Backlog").getByText("Drag me")).toHaveCount(0);
});

test("shows a dropped card immediately and restores it if saving fails", async ({ page }) => {
  await addCard(page, "Backlog", "Fragile");
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/cards/*/move", async (route) => {
    await gate;
    await route.abort();
  });

  await dragTo(page, card(page, "Fragile"), column(page, "Review"));
  await expect(column(page, "Review").getByText("Fragile")).toBeVisible();
  release();

  await expect(column(page, "Backlog").getByText("Fragile")).toBeVisible();
  await expect(page.getByText("Failed to fetch", { exact: true })).toBeVisible();
  await page.unroute("**/cards/*/move");
});

test("deletes a card", async ({ page }) => {
  await addCard(page, "Backlog", "Short lived");
  await page.getByRole("button", { name: "Open Short lived" }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete card" }).click();
  await expect(card(page, "Short lived")).toHaveCount(0);

  await page.reload();
  await expect(page.locator('[data-testid^="column-"]').first()).toBeVisible();
  await expect(card(page, "Short lived")).toHaveCount(0);
});

test("filters cards by search text", async ({ page }) => {
  await addCard(page, "Backlog", "Alpha task");
  await addCard(page, "Review", "Beta task");
  await page.getByPlaceholder("Search cards").fill("beta");
  await expect(card(page, "Beta task")).toBeVisible();
  await expect(card(page, "Alpha task")).toHaveCount(0);
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(card(page, "Alpha task")).toBeVisible();
});

test("lists my assigned cards in My work and opens them on their board", async ({ page }) => {
  await addCard(page, "Discovery", "Mine to do");
  await page.getByRole("button", { name: "Open Mine to do" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Assignee").selectOption({ index: 1 });
  await dialog.getByLabel("Due date").fill("2031-02-03");
  await expect(card(page, "Mine to do").getByText("Feb 3")).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "My work" }).click();
  await expect(page.getByRole("heading", { name: "My work" })).toBeVisible();
  const later = page.getByRole("region", { name: "Later" });
  await expect(later.getByText("My first board · Discovery")).toBeVisible();

  await later.getByRole("button", { name: /Mine to do/ }).click();
  await expect(page.getByRole("dialog", { name: "Card: Mine to do" })).toBeVisible();
  await expect(page.getByLabel("Board title")).toHaveValue("My first board");
});

test("reorders columns persistently", async ({ page }) => {
  const titles = () =>
    page.locator('[data-testid^="column-"]').evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
  await column(page, "Done").hover();
  await page.getByRole("button", { name: "Move column Done left" }).click();
  await expect.poll(titles).toEqual(["Backlog", "Discovery", "In Progress", "Done", "Review"]);

  await page.reload();
  await expect.poll(titles).toEqual(["Backlog", "Discovery", "In Progress", "Done", "Review"]);
});
