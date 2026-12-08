import { expect, test } from "@playwright/test";
import { PASSWORD, registerUser, signIn } from "./helpers";

test("rejects invalid credentials", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Username").fill("user");
  await page.getByLabel("Password").fill("incorrect");
  await page.getByRole("button", { name: "Sign in", exact: true }).last().click();
  await expect(page.getByText("Incorrect username or password.")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Boards" })).toHaveCount(0);
});

test("demo user sees the seeded board and the session survives a reload", async ({ page }) => {
  await signIn(page);
  await expect(page.getByLabel("Board title")).toHaveValue("Project Board");
  await expect(page.locator('[data-testid^="column-"]')).toHaveCount(5);

  await page.reload();
  await expect(page.getByLabel("Board title")).toHaveValue("Project Board");
});

test("registers, signs out, and signs back in", async ({ page }) => {
  const username = await registerUser(page, "reg", "Reg Tester");
  await expect(page.getByRole("navigation").getByText("Reg Tester")).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Username")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Username")).toBeVisible();

  await signIn(page, username, PASSWORD);
  await expect(page.getByLabel("Board title")).toHaveValue("My first board");
});

test("rejects a duplicate username", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("tab", { name: "Register" }).click();
  await page.getByLabel("Username").fill("user");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("That username is taken.")).toBeVisible();
});

test("changes the password from account settings", async ({ page }) => {
  const username = await registerUser(page, "pw");
  await page.getByRole("button", { name: "Account settings" }).click();
  const dialog = page.getByRole("dialog", { name: "Account settings" });
  await dialog.getByLabel("Current password").fill(PASSWORD);
  await dialog.getByLabel("New password").fill("another-pass");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole("button", { name: "Sign out" }).click();
  await signIn(page, username, "another-pass");
});
