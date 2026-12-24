import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClient } from "../../services/apiClient";
import { envelope, fakeServer, paged, renderAt, summary, type Server } from "./discussionsTestUtils";

vi.mock("../../services/apiClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/apiClient")>()),
  apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }
}));

// The requests the two discussion pages send. These must not change with the screens.
let server: Server;

beforeEach(() => {
  server = fakeServer();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

const lastFeed = () => vi.mocked(apiClient.get).mock.calls.filter(([url]) => url === "/discussions").slice(-1)[0]?.[1];

describe("discussion requests", () => {
  it("asks for the feed with every filter and for page 2", async () => {
    server.feed = () => envelope(paged([summary(1)], 20, 2));
    const user = userEvent.setup();
    renderAt("/discussions");
    await screen.findByRole("link", { name: "Post 1 title" });
    expect(lastFeed()).toEqual({ params: { page: 1, pageSize: 15 } });

    await user.click(screen.getByRole("button", { name: "Go to page 2" }));
    await waitFor(() => expect(lastFeed()).toEqual({ params: { page: 2, pageSize: 15 } }));

    await user.click(screen.getByRole("button", { name: "Equipment" }));
    await waitFor(() => expect(lastFeed()).toEqual({ params: { page: 1, pageSize: 15, categoryId: 2 } }));
    await user.click(screen.getByRole("checkbox", { name: /Important Only/ }));
    await user.type(screen.getByRole("textbox", { name: "Search discussions by title or content" }), "  pump  ");
    await waitFor(() =>
      expect(lastFeed()).toEqual({ params: { page: 1, pageSize: 15, categoryId: 2, search: "pump", importantOnly: true } })
    );
    await user.click(screen.getByRole("button", { name: "All Categories" }));
    await waitFor(() => expect(lastFeed()).toEqual({ params: { page: 1, pageSize: 15, search: "pump", importantOnly: true } }));
  });

  it("asks for one post and its history", async () => {
    server.post = (id) => envelope({ ...summary(id), isEdited: true, currentVersion: 2 });
    const user = userEvent.setup();
    renderAt("/discussions/1");
    await user.click(await screen.findByRole("button", { name: /v2 Edited|history/i }));
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledWith("/discussions/1/history"));
    expect(apiClient.get).toHaveBeenCalledWith("/discussions/1");
  });

  it("creates a post as multipart with the fields and files", async () => {
    const user = userEvent.setup();
    renderAt("/discussions");
    await user.click(await screen.findByRole("button", { name: "New Discussion" }));
    await user.type(screen.getByRole("textbox", { name: /^Title/ }), " Pump noise ");
    await user.type(screen.getByRole("textbox", { name: /^Content/ }), " Heard today ");
    await user.click(screen.getByRole("checkbox", { name: /Mark as Important/ }));
    const file = new File(["abc"], "note.txt", { type: "text/plain" });
    await user.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, file);
    await user.click(screen.getByRole("button", { name: "Publish Discussion" }));

    await waitFor(() => expect(apiClient.post).toHaveBeenCalledTimes(1));
    const [url, form, config] = vi.mocked(apiClient.post).mock.calls[0];
    expect(url).toBe("/discussions");
    expect(config).toEqual({ headers: { "Content-Type": "multipart/form-data" } });
    const entries = [...(form as FormData).entries()].map(([k, v]) => [k, v instanceof File ? v.name : v]);
    expect(entries).toEqual([
      ["title", "Pump noise"],
      ["content", "Heard today"],
      ["category", "1"],
      ["isImportant", "true"],
      ["files", "note.txt"]
    ]);
  });

  it("edits a post with If-Match", async () => {
    const user = userEvent.setup();
    renderAt("/discussions/1");
    await user.click(await screen.findByRole("button", { name: "Edit Post" }));
    const title = screen.getByRole("textbox", { name: /^Title/ });
    await user.clear(title);
    await user.type(title, "New title");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() =>
      expect(apiClient.put).toHaveBeenCalledWith(
        "/discussions/1",
        { title: "New title", content: "Body of post 1", category: 1, isImportant: false },
        { headers: { "If-Match": '"10"' } }
      )
    );
  });

  it("marks important and deletes the post", async () => {
    const user = userEvent.setup();
    renderAt("/discussions/1");
    await user.click(await screen.findByRole("button", { name: "Post actions for Post 1 title" }));
    await user.click(screen.getByRole("menuitem", { name: "Mark Important" }));
    await waitFor(() => expect(apiClient.patch).toHaveBeenCalledWith("/discussions/1/important"));

    await user.click(await screen.findByRole("button", { name: "Post actions for Post 1 title" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete Discussion" }));
    await user.click(screen.getByRole("button", { name: "Delete Post" }));
    await waitFor(() => expect(apiClient.delete).toHaveBeenCalledWith("/discussions/1"));
  });

  it("downloads an attachment as a blob", async () => {
    window.URL.createObjectURL = () => "blob:x";
    window.URL.revokeObjectURL = () => undefined;
    const user = userEvent.setup();
    renderAt("/discussions/1");
    await user.click(await screen.findByRole("button", { name: /Download sop\.pdf/ }));
    await waitFor(() =>
      expect(apiClient.get).toHaveBeenCalledWith("/discussions/1/attachments/5/download", { responseType: "blob" })
    );
  });

  it("adds, edits with If-Match and deletes a comment", async () => {
    const user = userEvent.setup();
    renderAt("/discussions/1");
    await user.type(await screen.findByRole("textbox", { name: "Comment" }), " Looks right ");
    await user.click(screen.getByRole("button", { name: "Post Comment" }));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith("/discussions/1/comments", { content: "Looks right" }));

    await user.click(screen.getAllByRole("button", { name: /^Edit comment/ })[0]);
    const editor = screen.getByRole("textbox", { name: /^Edit comment/ });
    await user.clear(editor);
    await user.type(editor, "Changed");
    await user.click(screen.getByRole("button", { name: /^Save( comment)?$/ }));
    await waitFor(() =>
      expect(apiClient.put).toHaveBeenCalledWith(
        "/discussions/1/comments/1",
        { content: "Changed" },
        { headers: { "If-Match": '"31"' } }
      )
    );

    await user.click((await screen.findAllByRole("button", { name: /^Delete comment/ }))[0]);
    await user.click(screen.getByRole("button", { name: "Delete Comment" }));
    await waitFor(() => expect(apiClient.delete).toHaveBeenCalledWith("/discussions/1/comments/1"));
  });
});
