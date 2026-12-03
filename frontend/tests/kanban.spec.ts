import { expect, test, type Page } from "@playwright/test";

const signIn = async (page: Page) => {
  await page.goto("/");
  await page.getByLabel("Username").fill("user");
  await page.getByLabel("Password").fill("password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator('[data-testid^="column-"]')).toHaveCount(5);
};

const dragCardToColumn = async (
  page: Page,
  cardId: string,
  columnId: string
) => {
  const card = page.getByTestId(`card-${cardId}`);
  const column = page.getByTestId(`column-${columnId}`);
  // Mouse coordinates must be inside the viewport; the board sits below the chat panel.
  await card.scrollIntoViewIfNeeded();
  const cardBox = await card.boundingBox();
  const columnBox = await column.boundingBox();
  if (!cardBox || !columnBox) {
    throw new Error("Unable to resolve drag coordinates.");
  }

  await page.mouse.move(
    cardBox.x + cardBox.width / 2,
    cardBox.y + cardBox.height / 2
  );
  await page.mouse.down();
  await page.mouse.move(
    columnBox.x + columnBox.width / 2,
    columnBox.y + 120,
    { steps: 12 }
  );
  await page.mouse.up();
};

test("requires valid credentials before showing the board", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("column-col-backlog")).not.toBeVisible();
  await page.getByLabel("Username").fill("user");
  await page.getByLabel("Password").fill("incorrect");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByText("Incorrect username or password.", { exact: true })
  ).toBeVisible();
  await expect(page.getByTestId("column-col-backlog")).not.toBeVisible();
});

test("loads the kanban board from the backend", async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Kanban Studio" })).toBeVisible();
});

test("persists a renamed column after reload and sign-in", async ({ page }) => {
  await signIn(page);
  const firstColumnTitle = page.getByLabel("Column title").first();
  await firstColumnTitle.fill("Queue");
  await firstColumnTitle.press("Enter");
  await expect(firstColumnTitle).toHaveValue("Queue");

  await page.reload();
  await signIn(page);
  await expect(page.getByLabel("Column title").first()).toHaveValue("Queue");
});

test("persists a created card after reload", async ({ page }) => {
  await signIn(page);
  const firstColumn = page.getByTestId("column-col-backlog");
  await firstColumn.getByRole("button", { name: /add a card/i }).click();
  await firstColumn.getByPlaceholder("Card title").fill("Playwright card");
  await firstColumn.getByPlaceholder("Details").fill("Added via e2e.");
  await firstColumn.getByRole("button", { name: /add card/i }).click();
  await expect(firstColumn.getByText("Playwright card")).toBeVisible();

  await page.reload();
  await signIn(page);
  await expect(
    page.getByTestId("column-col-backlog").getByText("Playwright card")
  ).toBeVisible();
});

test("persists card edits after reload", async ({ page }) => {
  await signIn(page);
  const card = page.getByTestId("card-card-1");
  await card.getByRole("button", { name: "Edit Align roadmap themes" }).click();
  await card.getByLabel("Edit card title").fill("Updated roadmap");
  await card.getByLabel("Edit card details").fill("Updated notes");
  await card.getByRole("button", { name: "Save changes" }).click();
  await expect(card.getByText("Updated roadmap")).toBeVisible();
  await expect(card.getByText("Updated notes")).toBeVisible();

  await page.reload();
  await signIn(page);
  const persistedCard = page.getByTestId("card-card-1");
  await expect(persistedCard.getByText("Updated roadmap")).toBeVisible();
  await expect(persistedCard.getByText("Updated notes")).toBeVisible();
});

test("persists a card move after reload", async ({ page }) => {
  await signIn(page);
  const targetColumn = page.getByTestId("column-col-review");
  await dragCardToColumn(page, "card-1", "col-review");
  await expect(targetColumn.getByTestId("card-card-1")).toBeVisible();

  await page.reload();
  await signIn(page);
  await expect(
    page.getByTestId("column-col-review").getByTestId("card-card-1")
  ).toBeVisible();
  await expect(
    page.getByTestId("column-col-backlog").getByTestId("card-card-1")
  ).toHaveCount(0);
});

test("shows a dropped card immediately and restores it if saving fails", async ({
  page,
}) => {
  await signIn(page);
  const sourceColumn = page.getByTestId("column-col-backlog");
  const targetColumn = page.getByTestId("column-col-review");
  const movePath = "**/api/users/user-1/board/cards/card-2/move";
  let releaseMove: () => void = () => {};
  let markRouteEntered: () => void = () => {};
  let markRouteFinished: () => void = () => {};
  let routeWasEntered = false;
  const routeEntered = new Promise<void>((resolve) => {
    markRouteEntered = resolve;
  });
  const routeFinished = new Promise<void>((resolve) => {
    markRouteFinished = resolve;
  });
  const moveGate = new Promise<void>((resolve) => {
    releaseMove = resolve;
  });
  await page.route(movePath, async (route) => {
    routeWasEntered = true;
    markRouteEntered();
    await moveGate;
    try {
      await route.abort();
    } finally {
      markRouteFinished();
    }
  });

  try {
    const requestStarted = page.waitForRequest((request) =>
      request.url().endsWith("/cards/card-2/move")
    );
    await dragCardToColumn(page, "card-2", "col-review");
    await requestStarted;
    await routeEntered;
    await expect(targetColumn.getByTestId("card-card-2")).toBeVisible({
      timeout: 1000,
    });
  } finally {
    releaseMove();
    if (routeWasEntered) {
      await routeFinished;
    }
    await page.unroute(movePath);
  }

  await expect(sourceColumn.getByTestId("card-card-2")).toBeVisible();
  await expect(page.getByText("Failed to fetch", { exact: true })).toBeVisible();
});

test("persists card deletion after reload", async ({ page }) => {
  await signIn(page);
  await page
    .getByTestId("card-card-8")
    .getByRole("button", { name: "Delete Close onboarding sprint" })
    .click();
  await expect(page.getByTestId("card-card-8")).toHaveCount(0);

  await page.reload();
  await signIn(page);
  await expect(page.getByTestId("card-card-8")).toHaveCount(0);
});

test("sign-out does not reset saved board changes", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Username")).toBeVisible();
  await expect(page.getByTestId("column-col-backlog")).not.toBeVisible();

  await signIn(page);
  await expect(page.getByLabel("Column title").first()).toHaveValue("Queue");
  await expect(
    page.getByTestId("card-card-1").getByText("Updated roadmap")
  ).toBeVisible();
  await expect(
    page.getByTestId("column-col-review").getByTestId("card-card-1")
  ).toBeVisible();
});
