import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import * as apiMock from "@/test/api-mock";

// Node 25+ defines its own global localStorage (undefined unless started with
// --localstorage-file), which stops Vitest from installing jsdom's. Use jsdom's.
const { jsdom } = globalThis as unknown as { jsdom: { window: Window } };
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: jsdom.window.localStorage,
});

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  // Mounted in the sidebar of every signed-in screen; tests override as needed.
  apiMock.listNotifications.mockResolvedValue({ unread: 0, items: [] });
  apiMock.markNotificationsRead.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
});
