import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClient } from "../../services/apiClient";
import {
  comment, deferred, detail, envelope, fakeServer, paged, renderAt, serverError, summary, type Server
} from "./discussionsTestUtils";

vi.mock("../../services/apiClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../services/apiClient")>()),
  apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }
}));

let server: Server;

beforeEach(() => {
  server = fakeServer();
  window.URL.createObjectURL = () => "blob:x";
  window.URL.revokeObjectURL = () => undefined;
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

const settle = (ms = 20) => act(() => new Promise((done) => setTimeout(done, ms)));
const commentBox = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Comment" });
const editor = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Edit comment" });
const editButtons = () => screen.getAllByRole("button", { name: /^Edit comment/ });
const feedCalls = () => vi.mocked(apiClient.get).mock.calls.filter(([url]) => url === "/discussions");
const discardQuestion = () => screen.queryByRole("alertdialog", { name: /discard/i });
const discard = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(within(await screen.findByRole("alertdialog", { name: /discard/i })).getByRole("button", { name: /discard/i }));
const menu = async (user: ReturnType<typeof userEvent.setup>, item: string, post = "Post 1 title") => {
  await user.click(await screen.findByRole("button", { name: `Post actions for ${post}` }));
  await user.click(screen.getByRole("menuitem", { name: item }));
};

describe("1 false conflict after marking important", () => {
  it.each([false, true])("edits from the version the server has now (strict %s)", async (strict) => {
    let version = 10;
    let important = false;
    server.post = (id) => envelope(detail(id, { version, isImportant: important }));
    server.important = () => {
      version = 11;
      important = true;
      return envelope({ isImportant: true });
    };
    const user = userEvent.setup();
    renderAt("/discussions/1", strict);
    await screen.findByText("Body of post 1");
    await user.type(commentBox(), "half typed");
    await menu(user, "Mark Important");
    await settle();
    expect(commentBox().value).toBe("half typed");

    await user.click(screen.getByRole("button", { name: "Edit Post" }));
    await user.type(screen.getByRole("textbox", { name: /^Title/ }), " more");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(apiClient.put).toHaveBeenCalled());
    expect(vi.mocked(apiClient.put).mock.calls[0][2]).toEqual({ headers: { "If-Match": '"11"' } });
    expect(apiClient.patch).toHaveBeenCalledTimes(1);
  });
});

describe("2 a real conflict", () => {
  it("offers the current version, keeps the typed text and saves from the new version only on request", async () => {
    let version = 10;
    server.post = (id) => envelope(detail(id, { version, content: version === 10 ? "Body of post 1" : "Their body" }));
    let saves = 0;
    server.updatePost = () =>
      ++saves === 1 ? serverError("Changed by someone else.", 409) : envelope(detail(1, { version: 13 }));
    const user = userEvent.setup();
    renderAt("/discussions/1");
    await user.click(await screen.findByRole("button", { name: "Edit Post" }));
    const content = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: /^Content/ });
    await user.clear(content());
    await user.type(content(), "My careful text");
    version = 12;
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(await screen.findByText("Changed by someone else.")).toBeTruthy();
    expect(content().value).toBe("My careful text");

    await user.click(screen.getByRole("button", { name: "Load the current version" }));
    await waitFor(() => expect(content().value).toBe("Their body"));
    const mine = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Your unsaved text" });
    expect(mine.value).toBe("My careful text");
    expect(mine.readOnly).toBe(true);
    expect(apiClient.put).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(apiClient.put).toHaveBeenCalledTimes(2));
    expect(vi.mocked(apiClient.put).mock.calls[1][2]).toEqual({ headers: { "If-Match": '"12"' } });
  });

  it("does the same for a comment edit", async () => {
    let version = 31;
    server.post = (id) =>
      envelope(detail(id, { comments: [{ ...comment(1, id, version === 31 ? "My own comment" : "Their comment"), version }] }));
    let saves = 0;
    server.updateComment = (id, commentId, content) =>
      ++saves === 1
        ? serverError("Changed by someone else.", 409)
        : envelope({ ...comment(commentId, id, content), version: 50 });
    const user = userEvent.setup();
    renderAt("/discussions/1");
    await user.click(await screen.findByRole("button", { name: /^Edit comment/ }));
    await user.clear(editor());
    await user.type(editor(), "My correction");
    version = 40;
    await user.click(screen.getByRole("button", { name: /^Save( comment)?$/ }));
    await user.click(await screen.findByRole("button", { name: "Load the current version" }));
    await waitFor(() => expect(editor().value).toBe("Their comment"));
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Your unsaved text" }).value).toBe("My correction");

    await user.type(editor(), " merged");
    await user.click(screen.getByRole("button", { name: /^Save( comment)?$/ }));
    await waitFor(() => expect(apiClient.put).toHaveBeenCalledTimes(2));
    expect(vi.mocked(apiClient.put).mock.calls[1][2]).toEqual({ headers: { "If-Match": '"40"' } });
  });
});

describe("3 the wrong post", () => {
  // The old page never asked; the new one does, and the question is answered "discard" here.
  const goTo = async (router: ReturnType<typeof renderAt>, path: string) => {
    await act(async () => {
      void router.navigate(path);
    });
    const question = discardQuestion();
    if (question) await userEvent.setup().click(within(question).getByRole("button", { name: /discard/i }));
    await settle();
  };

  it("does not carry a comment draft to another post", async () => {
    const router = renderAt("/discussions/1");
    await screen.findByText("Body of post 1");
    await userEvent.setup().type(commentBox(), "for post one");
    await goTo(router, "/discussions/2");
    await screen.findByText("Body of post 2");
    expect(commentBox().value).toBe("");
  });

  it("does not add a late comment of one post to the next", async () => {
    const late = deferred();
    server.addComment = () => late.promise;
    server.post = (id) => envelope(detail(id, { comments: [] }));
    const user = userEvent.setup();
    const router = renderAt("/discussions/1");
    await screen.findByText("Body of post 1");
    await user.type(commentBox(), "belongs to one");
    await user.click(screen.getByRole("button", { name: "Post Comment" }));
    await goTo(router, "/discussions/2");
    await screen.findByText("Body of post 2");
    await act(async () => late.resolve(comment(99, 1, "belongs to one")));
    await settle();
    expect(screen.queryByText("belongs to one")).toBeNull();
  });

  it("does not show a late answer of the post that was left", async () => {
    const late = deferred();
    server.post = (id) => (id === 1 ? late.promise : envelope(detail(id)));
    const router = renderAt("/discussions/1", true);
    await goTo(router, "/discussions/2");
    await screen.findByText("Body of post 2");
    await act(async () => late.resolve(detail(1)));
    await settle();
    expect(screen.getByText("Body of post 2")).toBeTruthy();
    expect(screen.queryByText("Body of post 1")).toBeNull();
  });

  it("says a non-numeric address is not a discussion instead of spinning", async () => {
    renderAt("/discussions/abc");
    await settle();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.getByText("Discussion not found.")).toBeTruthy();
    expect(apiClient.get).not.toHaveBeenCalled();
  });
});

describe("4 the feed", () => {
  it("sends one request for a typed word", async () => {
    const user = userEvent.setup();
    renderAt("/discussions");
    await screen.findByRole("link", { name: "Post 1 title" });
    await user.type(screen.getByRole("textbox", { name: "Search discussions by title or content" }), "pump");
    await settle(500);
    expect(feedCalls()).toHaveLength(2);
    expect(feedCalls()[1][1]).toEqual({ params: { page: 1, pageSize: 15, search: "pump" } });
  });

  it("ignores a slow earlier answer", async () => {
    const slow = deferred();
    server.feed = (params) => (params.categoryId === 2 ? slow.promise : envelope(paged([summary(params.categoryId === 3 ? 3 : 1)])));
    const user = userEvent.setup();
    renderAt("/discussions", true);
    await screen.findByRole("link", { name: "Post 1 title" });
    await user.click(screen.getByRole("button", { name: "Equipment" }));
    await user.click(screen.getByRole("button", { name: "Environmental Monitoring (EM)" }));
    await screen.findByRole("link", { name: "Post 3 title" });
    await act(async () => slow.resolve(paged([summary(2)])));
    await settle();
    expect(screen.getByRole("link", { name: "Post 3 title" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Post 2 title" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("loads once, page 1, after creating from page 2", async () => {
    server.feed = (params) => envelope(paged([summary(params.page === 2 ? 2 : 1)], 20, 2));
    const user = userEvent.setup();
    renderAt("/discussions");
    await user.click(await screen.findByRole("button", { name: "Go to page 2" }));
    await screen.findByRole("link", { name: "Post 2 title" });
    await user.click(screen.getByRole("button", { name: "New Discussion" }));
    await user.type(screen.getByRole("textbox", { name: /^Title/ }), "A");
    await user.type(screen.getByRole("textbox", { name: /^Content/ }), "B");
    const before = feedCalls().length;
    await user.click(screen.getByRole("button", { name: "Publish Discussion" }));
    await screen.findByRole("link", { name: "Post 1 title" });
    await settle();
    expect(feedCalls().slice(before).map(([, config]) => config)).toEqual([{ params: { page: 1, pageSize: 15 } }]);
  });

  it("goes back a page when the last post of a page is deleted", async () => {
    let total = 16;
    server.feed = (params) => envelope(paged(params.page === 2 ? [summary(2)] : [summary(1)], total, total > 15 ? 2 : 1));
    server.remove = () => {
      total = 15;
      return envelope(null);
    };
    const user = userEvent.setup();
    renderAt("/discussions");
    await user.click(await screen.findByRole("button", { name: "Go to page 2" }));
    await screen.findByRole("link", { name: "Post 2 title" });
    await menu(user, "Delete Discussion", "Post 2 title");
    await user.click(screen.getByRole("button", { name: "Delete Post" }));
    expect(await screen.findByRole("link", { name: "Post 1 title" })).toBeTruthy();
    expect(screen.queryByText("No discussions found")).toBeNull();
  });

  it("does not read a failed load as no discussions, and can retry", async () => {
    let fail = true;
    server.feed = () => (fail ? serverError("Database is busy.") : envelope(paged([summary(1)])));
    const user = userEvent.setup();
    renderAt("/discussions", true);
    expect(await screen.findByText("Database is busy.")).toBeTruthy();
    await settle();
    expect(screen.queryByText("No discussions found")).toBeNull();
    fail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("link", { name: "Post 1 title" })).toBeTruthy();
    expect(screen.queryByText("Database is busy.")).toBeNull();
  });
});

describe("5 typed text is not lost silently", () => {
  it("asks before closing a new post with text, and not when nothing was typed", async () => {
    const user = userEvent.setup();
    renderAt("/discussions");
    await user.click(await screen.findByRole("button", { name: "New Discussion" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(discardQuestion()).toBeNull();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(screen.getByRole("button", { name: "New Discussion" }));
    await user.type(screen.getByRole("textbox", { name: /^Title/ }), "Keep me");
    await user.keyboard("{Escape}");
    expect(await screen.findByRole("alertdialog", { name: /discard/i })).toBeTruthy();
  });

  it("asks before closing an edited post", async () => {
    const user = userEvent.setup();
    renderAt("/discussions/1");
    await user.click(await screen.findByRole("button", { name: "Edit Post" }));
    await user.type(screen.getByRole("textbox", { name: /^Content/ }), " changed");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("alertdialog", { name: /discard/i })).toBeTruthy();
    await discard(user);
    await user.click(await screen.findByRole("button", { name: "Edit Post" }));
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: /^Content/ }).value).toBe("Body of post 1");
  });

  it("asks before dropping a comment edit for another one, or on cancel", async () => {
    server.post = (id) => envelope(detail(id, { comments: [comment(1, id, "First"), comment(2, id, "Second")] }));
    const user = userEvent.setup();
    renderAt("/discussions/1");
    await screen.findByText("First");
    await user.click(editButtons()[0]);
    await user.type(editor(), " changed");
    await user.click(screen.getAllByRole("button", { name: /^Edit comment/ }).slice(-1)[0]);
    const question = await screen.findByRole("alertdialog", { name: /discard/i });
    await user.click(within(question).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(discardQuestion()).toBeNull());
    expect(editor().value).toBe("First changed");

    await user.click(screen.getByRole("button", { name: /^Cancel editing/ }));
    await discard(user);
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Edit comment" })).toBeNull());
    expect(screen.getByText("First")).toBeTruthy();
  });

  it.each([
    ["a comment draft", false],
    ["a comment edit", true]
  ])("asks before leaving the page with %s", async (_name, edit) => {
    const user = userEvent.setup();
    const router = renderAt("/discussions/1");
    await screen.findByText("Body of post 1");
    if (edit) {
      await user.click(editButtons()[0]);
      await user.type(editor(), " changed");
    } else {
      await user.type(commentBox(), "draft");
    }
    await act(async () => {
      void router.navigate("/elsewhere");
    });
    expect(await screen.findByRole("alertdialog", { name: /discard/i })).toBeTruthy();
    expect(screen.queryByText("Elsewhere")).toBeNull();
    await discard(user);
    expect(await screen.findByText("Elsewhere")).toBeTruthy();
  });

  it("leaves without a question after deleting the post, whatever was typed", async () => {
    const user = userEvent.setup();
    const router = renderAt("/discussions/1");
    await screen.findByText("Body of post 1");
    await user.type(commentBox(), "draft");
    await menu(user, "Delete Discussion");
    await user.click(screen.getByRole("button", { name: "Delete Post" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/discussions"));
  });
});

describe("6 failures stay on screen with the server's reason", () => {
  it("keeps a failed comment and its text", async () => {
    server.addComment = () => serverError("Discussion is closed.");
    const user = userEvent.setup();
    renderAt("/discussions/1", true);
    await screen.findByText("Body of post 1");
    await user.type(commentBox(), "my words");
    await user.click(screen.getByRole("button", { name: "Post Comment" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Discussion is closed.");
    expect(commentBox().value).toBe("my words");
    expect(apiClient.post).toHaveBeenCalledTimes(1);
  });

  it("shows a failed comment edit in the editor", async () => {
    server.updateComment = () => serverError("Comment is locked.");
    const user = userEvent.setup();
    renderAt("/discussions/1");
    await screen.findByText("Body of post 1");
    await user.click(editButtons()[0]);
    await user.type(editor(), " changed");
    await user.click(screen.getByRole("button", { name: /^Save( comment)?$/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("Comment is locked.");
    expect(editor().value).toBe("My own comment changed");
  });

  it("shows a failed delete of a post and of a comment in the confirmation", async () => {
    server.remove = () => serverError("Record is on hold.");
    const user = userEvent.setup();
    renderAt("/discussions/1");
    await screen.findByText("Body of post 1");
    await menu(user, "Delete Discussion");
    await user.click(screen.getByRole("button", { name: "Delete Post" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Record is on hold.");
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

    await user.click(screen.getAllByRole("button", { name: /^Delete comment/ })[0]);
    await user.click(screen.getByRole("button", { name: "Delete Comment" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Record is on hold.");
    expect(screen.getByRole("alertdialog")).toBeTruthy();
  });

  it.each(["/discussions", "/discussions/1"])("keeps a failed important mark on %s", async (path) => {
    server.important = () => serverError("Not allowed today.");
    const user = userEvent.setup();
    renderAt(path);
    await menu(user, "Mark Important");
    expect((await screen.findByRole("alert")).textContent).toContain("Not allowed today.");
  });

  it("keeps a failed delete from the feed in its confirmation", async () => {
    server.remove = () => serverError("Record is on hold.");
    const user = userEvent.setup();
    renderAt("/discussions");
    await menu(user, "Delete Discussion");
    await user.click(screen.getByRole("button", { name: "Delete Post" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Record is on hold.");
  });

  it("reports a failed download", async () => {
    server.download = () => serverError("File integrity verification failed.");
    const user = userEvent.setup();
    renderAt("/discussions/1");
    await user.click(await screen.findByRole("button", { name: "Download sop.pdf" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Could not download sop.pdf.");
    expect(alert.textContent).toContain("File integrity verification failed.");
  });
});

describe("7 double submit", () => {
  it("saves a comment edit once and shows it is busy", async () => {
    const slow = deferred();
    server.updateComment = () => slow.promise;
    const user = userEvent.setup();
    renderAt("/discussions/1", true);
    await screen.findByText("Body of post 1");
    await user.click(editButtons()[0]);
    await user.type(editor(), " changed");
    const save = screen.getByRole("button", { name: /^Save( comment)?$/ });
    await user.dblClick(save);
    expect(apiClient.put).toHaveBeenCalledTimes(1);
    expect(save.hasAttribute("disabled")).toBe(true);
    await act(async () => slow.resolve(comment(1, 1, "My own comment changed")));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Edit comment" })).toBeNull());
  });

  it.each([
    ["the feed", "/discussions", "Delete Post"],
    ["the post page", "/discussions/1", "Delete Post"],
    ["a comment", "/discussions/1", "Delete Comment"]
  ])("keeps the delete confirmation of %s open and busy until the answer", async (name, path, button) => {
    const slow = deferred();
    server.remove = () => slow.promise;
    const user = userEvent.setup();
    renderAt(path);
    if (name === "a comment") {
      await screen.findByText("Body of post 1");
      await user.click(screen.getAllByRole("button", { name: /^Delete comment/ })[0]);
    } else {
      await menu(user, "Delete Discussion");
    }
    const confirm = screen.getByRole("button", { name: button });
    await user.dblClick(confirm);
    expect(apiClient.delete).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(confirm.hasAttribute("disabled")).toBe(true);
    await act(async () => slow.resolve(null));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });
});

describe("8 files", () => {
  const picker = () => document.querySelector<HTMLInputElement>('input[type="file"]')!;

  it("accepts the same file again after it was removed, and keeps the limits in view", async () => {
    const user = userEvent.setup();
    renderAt("/discussions");
    await user.click(await screen.findByRole("button", { name: "New Discussion" }));
    const file = new File(["abc"], "note.txt", { type: "text/plain" });
    await user.upload(picker(), file);
    expect(screen.getByRole("dialog").textContent).toContain("Up to 5 files, 10 MB each.");
    // A browser raises no change event when the chosen value is the one the input already holds.
    expect(picker().value).toBe("");
    await user.click(screen.getByTestId("CancelIcon"));
    await user.upload(picker(), file);
    expect(screen.getByText(/note\.txt/)).toBeTruthy();
  });
});

describe("9 category in the edit dialog", () => {
  it("shows the category the server sent by name, and saves it as a number", async () => {
    server.post = (id) => envelope(detail(id, { category: "Equipment", categoryName: "Equipment" }));
    const user = userEvent.setup();
    renderAt("/discussions/1");
    await user.click(await screen.findByRole("button", { name: /edit post/i }));
    expect(screen.getByRole("combobox", { name: "Category" }).textContent).toBe("Equipment");
    // Opening the dialog is not a change.
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(discardQuestion()).toBeNull();
    await user.click(await screen.findByRole("button", { name: /edit post/i }));
    await user.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(apiClient.put).toHaveBeenCalled());
    expect(vi.mocked(apiClient.put).mock.calls[0][1]).toMatchObject({ category: 2 });
  });
});
