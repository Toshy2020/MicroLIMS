import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClient } from "../../services/apiClient";
import { formatDateTimeWithTimeZone, formatLabDate } from "../../utils/formatDate";
import { detail, envelope, fakeServer, paged, renderAt, summary, type Server } from "./discussionsTestUtils";

vi.mock("../../services/apiClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/apiClient")>()),
  apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }
}));

let server: Server;
const matchMedia = window.matchMedia;
const edited = { isEdited: true, currentVersion: 2, isImportant: true, lastEditedAt: "2026-11-16T09:00:00Z" };

beforeEach(() => {
  server = fakeServer();
});

afterEach(() => {
  window.matchMedia = matchMedia;
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

describe("discussion screens", () => {
  it.each([false, true])("feed: one h1, one link per card, dates and state in text (strict %s)", async (strict) => {
    server.feed = () => envelope(paged([summary(1, edited)]));
    renderAt("/discussions", strict);
    const link = await screen.findByRole("link", { name: "Post 1 title" });
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 2, name: "Post 1 title" })).toBeTruthy();
    expect(screen.getAllByRole("link")).toEqual([link]);
    expect(screen.getByText("2 comments")).toBeTruthy();
    expect(screen.getByText("1 attachment")).toBeTruthy();
    expect(screen.getByText("Important")).toBeTruthy();
    expect(screen.getByText(new RegExp(formatLabDate("2026-11-15T08:30:00Z")))).toBeTruthy();
    expect(screen.getByText(`Edited ${formatDateTimeWithTimeZone(edited.lastEditedAt)}`)).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Showing 1 of 1 discussions");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("feed: names the menu item for what it does and exposes the chosen category", async () => {
    const user = userEvent.setup();
    renderAt("/discussions");
    await screen.findByRole("link", { name: "Post 1 title" });
    const water = screen.getByRole("button", { name: "Water" });
    expect(water.getAttribute("aria-pressed")).toBe("false");
    await user.click(water);
    expect(water.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "All Categories" }).getAttribute("aria-pressed")).toBe("false");
    await user.click(await screen.findByRole("button", { name: "Post actions for Post 1 title" }));
    expect(screen.getByRole("menuitem", { name: "Open discussion" }).getAttribute("href")).toBe("/discussions/1");
  });

  it("feed: a phone gets a labelled category list", async () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes("max-width"),
      media: query,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      onchange: null,
      dispatchEvent: () => false
    })) as typeof window.matchMedia;
    const user = userEvent.setup();
    renderAt("/discussions");
    await screen.findByRole("link", { name: "Post 1 title" });
    await user.click(screen.getByRole("combobox", { name: "Category" }));
    await user.click(screen.getByRole("option", { name: "Equipment" }));
    await waitFor(() =>
      expect(apiClient.get).toHaveBeenLastCalledWith("/discussions", { params: { page: 1, pageSize: 15, categoryId: 2 } })
    );
  });

  it.each([false, true])("post: the title is the h1, sections are h2, comments are a named list (strict %s)", async (strict) => {
    server.post = (id) => envelope(detail(id, edited));
    renderAt("/discussions/1", strict);
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe("Post 1 title");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Attachments (1)", "Comments (2)"]);
    expect(within(screen.getByRole("list", { name: "Discussion comments" })).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText(`Edited ${formatDateTimeWithTimeZone(edited.lastEditedAt)}`)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("comment: buttons name the author and focus follows the editor", async () => {
    const user = userEvent.setup();
    renderAt("/discussions/1");
    const edit = await screen.findByRole("button", { name: "Edit comment by Me Myself" });
    expect(edit.textContent).toBe("Edit");
    expect(screen.getByRole("button", { name: "Delete comment by Me Myself" }).textContent).toBe("Delete");
    expect(screen.queryByRole("button", { name: /by Alice Stone/ })).toBeNull();
    await user.click(edit);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Edit comment" })));
    expect(screen.getByRole("button", { name: "Save comment" }).textContent).toBe("Save");
    await user.click(screen.getByRole("button", { name: "Cancel editing" }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit comment by Me Myself" }))
    );

    await user.click(screen.getByRole("button", { name: "Edit comment by Me Myself" }));
    await user.type(screen.getByRole("textbox", { name: "Edit comment" }), " x");
    await user.click(screen.getByRole("button", { name: "Cancel editing" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: /discard/i }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit comment by Me Myself" }))
    );

    await user.click(screen.getByRole("button", { name: "Delete comment by Me Myself" }));
    await user.click(screen.getByRole("button", { name: "Delete Comment" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("region", { name: "Comments (1)" })));
  });
});
