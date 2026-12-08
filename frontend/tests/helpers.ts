import { expect, type Browser, type Locator, type Page } from "@playwright/test";

let counter = 0;

/** A username unique to this run, so tests never share accounts or boards. */
export const uniqueName = (prefix: string) =>
  `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}`.slice(0, 32);

export const PASSWORD = "secret-pass";

export const signIn = async (page: Page, username = "user", password = "password") => {
  await page.goto("/");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).last().click();
  await expect(page.getByRole("navigation", { name: "Boards" })).toBeVisible();
};

/** Register a fresh user in a new page; they land on their starter board. */
export const registerUser = async (page: Page, prefix = "e2e", displayName?: string) => {
  const username = uniqueName(prefix);
  await page.goto("/");
  await page.getByRole("tab", { name: "Register" }).click();
  await page.getByLabel("Username").fill(username);
  if (displayName) {
    await page.getByLabel(/Display name/).fill(displayName);
  }
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByLabel("Board title")).toHaveValue("My first board");
  return username;
};

export const newUserPage = async (browser: Browser, prefix: string, displayName?: string) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const username = await registerUser(page, prefix, displayName);
  return { page, username, context };
};

export const column = (page: Page, title: string) => page.getByRole("region", { name: title, exact: true });

export const card = (page: Page, title: string) =>
  page.locator('[data-testid^="card-"]').filter({ hasText: title });

export const addCard = async (page: Page, columnTitle: string, title: string) => {
  const target = column(page, columnTitle);
  await target.getByRole("button", { name: "Add a card" }).click();
  await target.getByPlaceholder("Card title").fill(title);
  await target.getByRole("button", { name: "Add card" }).click();
  await expect(target.getByText(title)).toBeVisible();
  await target.getByRole("button", { name: "Cancel" }).click();
};

export const dragTo = async (page: Page, source: Locator, target: Locator) => {
  await source.scrollIntoViewIfNeeded();
  const from = await source.boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) {
    throw new Error("Unable to resolve drag coordinates.");
  }
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + 80, { steps: 12 });
  await page.mouse.up();
};
