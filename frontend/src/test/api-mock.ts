/**
 * Drop-in replacement for "@/lib/api" in component tests:
 *   vi.mock("@/lib/api", () => import("@/test/api-mock"));
 * Every request function is a vi.fn(); errors and helpers are the real ones.
 */
import { vi } from "vitest";

export { ApiError, errorMessage } from "@/lib/errors";

export const getMe = vi.fn();
export const login = vi.fn();
export const register = vi.fn();
export const logout = vi.fn();
export const updateProfile = vi.fn();
export const searchUsers = vi.fn();
export const listBoards = vi.fn();
export const listMyCards = vi.fn();
export const listNotifications = vi.fn();
export const markNotificationsRead = vi.fn();
export const createBoard = vi.fn();
export const getBoard = vi.fn();
export const updateBoard = vi.fn();
export const deleteBoard = vi.fn();
export const addMember = vi.fn();
export const updateMember = vi.fn();
export const removeMember = vi.fn();
export const createColumn = vi.fn();
export const renameColumn = vi.fn();
export const deleteColumn = vi.fn();
export const moveColumn = vi.fn();
export const createCard = vi.fn();
export const updateCard = vi.fn();
export const deleteCard = vi.fn();
export const moveCard = vi.fn();
export const listComments = vi.fn();
export const addComment = vi.fn();
export const deleteComment = vi.fn();
export const listActivity = vi.fn();
export const getReports = vi.fn();
export const getChatMessages = vi.fn();
export const chatWithBoard = vi.fn();
