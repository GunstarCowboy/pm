import { expect, test, type Page } from "@playwright/test";
import { addCard, card, column, newUserPage } from "./helpers";

const share = async (owner: Page, username: string, role: "editor" | "viewer") => {
  await owner.getByRole("button", { name: "Share", exact: true }).click();
  const dialog = owner.getByRole("dialog", { name: "Share board" });
  await dialog.getByLabel("Invite by username").fill(username);
  await dialog.getByLabel("Role for new member").selectOption(role);
  await dialog.getByRole("button", { name: "Invite" }).click();
  await expect(dialog.getByText(`@${username}`)).toBeVisible();
  return dialog;
};

const openSharedBoard = async (page: Page, boardTitle: string) => {
  await page.reload();
  const nav = page.getByRole("navigation", { name: "Boards" });
  await nav.getByRole("button", { name: new RegExp(boardTitle) }).click();
};

test("owner shares a board; roles control what collaborators can do", async ({ browser }) => {
  const owner = await newUserPage(browser, "owner", "Olive Owner");
  const guest = await newUserPage(browser, "guest", "Gus Guest");

  await owner.page.getByLabel("Board title").fill("Team roadmap");
  await owner.page.getByLabel("Board title").press("Enter");
  await addCard(owner.page, "Backlog", "Shared task");

  // Viewer: can see and comment, cannot edit.
  const dialog = await share(owner.page, guest.username, "viewer");
  await dialog.getByRole("button", { name: "Done" }).click();

  // The guest is notified and can jump straight to the shared board.
  await guest.page.reload();
  await guest.page.getByRole("button", { name: "Notifications (1 unread)" }).click();
  await guest.page
    .getByRole("dialog", { name: "Notifications" })
    .getByRole("button", { name: /shared “Team roadmap” with you as viewer/ })
    .click();
  await expect(guest.page.getByRole("heading", { name: "Team roadmap" })).toBeVisible();
  await expect(guest.page.getByRole("button", { name: "Notifications", exact: true })).toBeVisible();
  await expect(guest.page.getByText("View only")).toBeVisible();
  await expect(guest.page.getByRole("button", { name: "Add a card" })).toHaveCount(0);
  await guest.page.getByRole("button", { name: "Open Shared task" }).click();
  const detail = guest.page.getByRole("dialog");
  await expect(detail.getByLabel("Priority", { exact: true })).toBeDisabled();
  await detail.getByLabel("Write a comment").fill("Viewer feedback");
  await detail.getByRole("button", { name: "Post comment" }).click();
  await expect(detail.getByRole("listitem").filter({ hasText: "Viewer feedback" })).toBeVisible();

  // Promote to editor: the guest can now add cards that the owner sees.
  await owner.page.getByRole("button", { name: "Share", exact: true }).click();
  await owner.page.getByLabel("Role for Gus Guest").selectOption("editor");
  await owner.page.keyboard.press("Escape");

  await openSharedBoard(guest.page, "Team roadmap");
  await addCard(guest.page, "Review", "Added by guest");
  await owner.page.reload();
  await expect(column(owner.page, "Review").getByText("Added by guest")).toBeVisible();
  await owner.page.getByRole("button", { name: "Open Shared task" }).click();
  await expect(owner.page.getByRole("dialog").getByText("Viewer feedback")).toBeVisible();
  await owner.page.keyboard.press("Escape");

  // The activity feed attributes changes to each person.
  await owner.page.getByRole("button", { name: "Activity" }).click();
  const feed = owner.page.getByRole("complementary", { name: "Activity" });
  await expect(feed.getByText("added “Added by guest” to Review")).toBeVisible();
  await expect(feed.getByText("Gus Guest").first()).toBeVisible();
  await feed.getByRole("button", { name: "Close activity" }).click();

  // Removing access hides the board from the guest.
  await owner.page.getByRole("button", { name: "Share", exact: true }).click();
  await owner.page.getByRole("button", { name: "Remove Gus Guest" }).click();
  await expect(owner.page.getByText(`@${guest.username}`)).toHaveCount(0);

  await guest.page.reload();
  await expect(guest.page.getByRole("navigation").getByText("Team roadmap")).toHaveCount(0);
  await expect(card(guest.page, "Added by guest")).toHaveCount(0);

  await owner.context.close();
  await guest.context.close();
});

test("a collaborator can leave a shared board", async ({ browser }) => {
  const owner = await newUserPage(browser, "lead");
  const member = await newUserPage(browser, "mate");
  await owner.page.getByLabel("Board title").fill("Leavable");
  await owner.page.getByLabel("Board title").press("Enter");
  await share(owner.page, member.username, "editor");

  await openSharedBoard(member.page, "Leavable");
  await member.page.getByRole("button", { name: "Share", exact: true }).click();
  await member.page.getByRole("button", { name: "Leave board" }).click();
  await expect(member.page.getByRole("navigation").getByText("Leavable")).toHaveCount(0);
  await expect(member.page.getByLabel("Board title")).toHaveValue("My first board");

  await owner.context.close();
  await member.context.close();
});
