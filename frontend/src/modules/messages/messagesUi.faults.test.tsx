import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClient } from "../../services/apiClient";
import {
  conversation, deferred, envelope, fakeServer, message, renderMessages, serverError, type Server
} from "./messagesTestUtils";

vi.mock("../../services/apiClient", () => ({
  apiClient: { get: vi.fn(), post: vi.fn() }
}));

let server: Server;

beforeEach(() => {
  Element.prototype.scrollIntoView = () => undefined;
  server = fakeServer();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

const row = (name: string) => screen.getByRole("button", { name: new RegExp(name) });
const box = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
// MUI keeps the old number inside a hidden badge, so only a visible badge counts.
const badge = (name: string) => row(name).querySelector(".MuiBadge-badge:not(.MuiBadge-invisible)")?.textContent ?? null;
const settle = () => act(() => new Promise((done) => setTimeout(done, 20)));
const signal = async (connection: ReturnType<typeof renderMessages>) => {
  await act(async () => connection.emitSignal({ kind: "messages", key: "user:7" }));
};
const postedTo = (url: string) => vi.mocked(apiClient.post).mock.calls.filter(([u]) => u === url);

async function open() {
  const connection = renderMessages();
  await screen.findByText("Hello from thread 1");
  return connection;
}

describe("drafts belong to their conversation", () => {
  it("does not carry a half typed message over, and does not lose it", async () => {
    const user = userEvent.setup();
    await open();
    await user.type(box(), "for Alice only");

    await user.click(row("Bob Reed"));
    await screen.findByText("Hello from thread 2");
    expect(box().value).toBe("");

    await user.click(row("Alice Stone"));
    await screen.findByText("Hello from thread 1");
    expect(box().value).toBe("for Alice only");
  });
});

describe("late responses stay with their own thread", () => {
  it("ignores a slow load of the conversation that was left", async () => {
    const user = userEvent.setup();
    const slow = deferred();
    server.messages = (id) => (id === 1 ? slow.promise : envelope([message(200, 2, "Hello from thread 2")]));
    renderMessages();
    await user.click(await screen.findByRole("button", { name: /Bob Reed/ }));
    await screen.findByText("Hello from thread 2");

    await act(async () => slow.resolve([message(100, 1, "Secret for Alice thread")]));
    await settle();

    expect(screen.queryByText("Secret for Alice thread")).toBeNull();
    expect(screen.getByText("Hello from thread 2")).toBeTruthy();
    expect(postedTo("/messages/conversations/1/read")).toHaveLength(0);
  });

  it("does not append a send that finishes after switching to the other thread", async () => {
    const user = userEvent.setup();
    const slow = deferred();
    server.send = () => slow.promise;
    await open();
    await user.type(box(), "late one{Enter}");
    await user.click(row("Bob Reed"));
    await screen.findByText("Hello from thread 2");

    await act(async () => slow.resolve(message(101, 1, "late one", 7, "Me Myself")));
    await settle();
    expect(screen.queryByText("late one", { selector: "p" })).toBeNull();

    await user.click(row("Alice Stone"));
    expect(await screen.findByText("late one", { selector: "p" })).toBeTruthy();
    expect(box().value).toBe("");
  });
});

describe("a send keeps the text until the server confirms", () => {
  it("clears only after the answer", async () => {
    const user = userEvent.setup();
    const slow = deferred();
    server.send = () => slow.promise;
    await open();
    await user.type(box(), "hold me{Enter}");
    expect(box().value).toBe("hold me");

    await act(async () => slow.resolve(message(101, 1, "hold me", 7, "Me Myself")));
    await waitFor(() => expect(box().value).toBe(""));
  });

  it("keeps the text and a lasting error on failure, also across a switch", async () => {
    const user = userEvent.setup();
    server.send = () => serverError("Server said no");
    await open();
    await user.type(box(), "precious{Enter}");

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Failed to send message.");
    expect(alert.textContent).toContain("Server said no");
    expect(box().value).toBe("precious");

    await user.click(row("Bob Reed"));
    await screen.findByText("Hello from thread 2");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(within(row("Alice Stone")).getByText("Not sent")).toBeTruthy();

    await user.click(row("Alice Stone"));
    expect((await screen.findByRole("alert")).textContent).toContain("Server said no");
    expect(box().value).toBe("precious");

    server.send = () => envelope(message(101, 1, "precious", 7, "Me Myself"));
    await user.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(box().value).toBe(""));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("Not sent")).toBeNull();
  });
});

describe("failed loads are not hidden", () => {
  it("shows an error with Retry instead of No messages", async () => {
    const user = userEvent.setup();
    server.messages = () => serverError("Thread unavailable");
    renderMessages();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Thread unavailable");
    expect(screen.queryByText(/No messages in this conversation/)).toBeNull();

    server.messages = () => envelope([message(100, 1, "Back again")]);
    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Back again")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps messages on a failed refresh, says they may be out of date, and clears that later", async () => {
    const connection = await open();
    server.messages = () => serverError("Refresh broke");
    await signal(connection);

    expect(await screen.findByText(/may be out of date/)).toBeTruthy();
    expect(screen.getByText("Hello from thread 1")).toBeTruthy();

    server.messages = () => envelope([message(100, 1, "Hello from thread 1")]);
    await signal(connection);
    await waitFor(() => expect(screen.queryByText(/may be out of date/)).toBeNull());
  });

  it("does not read as no conversations when the list fails, and Retry recovers", async () => {
    const user = userEvent.setup();
    server.conversations = () => serverError("List unavailable");
    renderMessages();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("List unavailable");
    expect(screen.queryByText(/No conversations yet/)).toBeNull();

    server.conversations = () => envelope([conversation(1, "Alice Stone", 8)]);
    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Hello from thread 1")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("clears the page error after a later successful refresh", async () => {
    const connection = await open();
    server.conversations = () => serverError("List refresh broke");
    await signal(connection);
    expect(await screen.findByText(/List refresh broke/)).toBeTruthy();

    server.conversations = () => envelope([conversation(1, "Alice Stone", 8)]);
    await signal(connection);
    await waitFor(() => expect(screen.queryByText(/List refresh broke/)).toBeNull());
  });

  it("does not present a failed mark read as a failed load", async () => {
    server.read = () => serverError("Read failed");
    await open();
    await settle();
    expect(screen.getByText("Hello from thread 1")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/could not be loaded|may be out of date/i)).toBeNull();
  });
});

describe("mark read", () => {
  it("never sends two for one thread at the same moment", async () => {
    const reads: ReturnType<typeof deferred>[] = [];
    server.read = () => {
      const read = deferred();
      reads.push(read);
      return read.promise;
    };
    renderMessages(undefined, true);
    await screen.findByText("Hello from thread 1");
    await settle();
    expect(reads).toHaveLength(1);
    await act(async () => reads[0].resolve(null));
    await settle();
    // The same newest message is already confirmed, so nothing is left to send.
    expect(reads).toHaveLength(1);
  });

  it("does not report a failure when another window of the same user marked it first", async () => {
    server.read = () => Promise.reject(Object.assign(new Error("Conflict"), { response: { status: 409, data: {} } }));
    renderMessages();
    await screen.findByText("Hello from thread 1");
    await settle();
    expect(postedTo("/messages/conversations/1/read")).toHaveLength(1);
    expect(screen.queryByText(/could not be marked as read/i)).toBeNull();
  });

  it("still says so when the server really failed", async () => {
    server.read = () => serverError("Read failed");
    renderMessages();
    expect(await screen.findByText(/could not be marked as read/i)).toBeTruthy();
  });
});

describe("unread count", () => {
  it("stays until the server confirms mark read, then comes from the server", async () => {
    const user = userEvent.setup();
    let unread = 2;
    const read = deferred();
    const list = () => envelope([conversation(1, "Alice Stone", 8), conversation(2, "Bob Reed", 9, unread)]);
    server.conversations = list;
    await open();

    // Hold both the confirmation and any list answer, so only local state could change the count.
    server.read = () => read.promise;
    server.conversations = () => deferred().promise;
    await user.click(row("Bob Reed"));
    await waitFor(() => expect(postedTo("/messages/conversations/2/read")).toHaveLength(1));
    expect(badge("Bob Reed")).toBe("2");

    unread = 0;
    server.conversations = list;
    await act(async () => read.resolve(null));
    await waitFor(() => expect(badge("Bob Reed")).toBeNull());
  });
});

describe("new conversation dialog", () => {
  async function openDialog(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("button", { name: /new message/i }));
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledWith("/users/directory"));
  }
  const initial = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: /initial message/i });
  async function pick(user: ReturnType<typeof userEvent.setup>, name: RegExp) {
    await user.click(screen.getByRole("combobox", { name: /select (recipient|participants)/i }));
    await user.click(await screen.findByRole("option", { name }));
  }

  it("asks before discarding entries and resets after a confirmed discard", async () => {
    const user = userEvent.setup();
    await open();
    await openDialog(user);
    await user.type(initial(), "draft text");

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    const ask = await screen.findByRole("alertdialog");
    await user.click(within(ask).getByRole("button", { name: /keep editing|cancel/i }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(initial().value).toBe("draft text");

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: /discard/i }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

    await openDialog(user);
    expect(initial().value).toBe("");
  });

  it("asks before dropping participants when switching from group to direct", async () => {
    const user = userEvent.setup();
    await open();
    await openDialog(user);
    await user.click(screen.getByRole("radio", { name: /group conversation/i }));
    await pick(user, /alice stone/i);
    await pick(user, /bob reed/i);

    await user.click(screen.getByRole("radio", { name: /direct message/i }));
    const ask = await screen.findByRole("alertdialog");
    expect(ask.textContent).toContain("Bob Reed");
    await user.click(within(ask).getByRole("button", { name: /cancel/i }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect((screen.getByRole("radio", { name: /group conversation/i }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText("Bob Reed", { selector: ".MuiChip-label" })).toBeTruthy();

    await user.click(screen.getByRole("radio", { name: /direct message/i }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: /remove/i }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByRole<HTMLInputElement>("combobox", { name: /select recipient/i }).value).toContain("Alice Stone");
  });

  it("keeps entries when the server refuses", async () => {
    const user = userEvent.setup();
    server.create = () => serverError("Inactive users cannot be added");
    await open();
    await openDialog(user);
    await pick(user, /bob reed/i);
    await user.type(initial(), "keep this");
    await user.click(screen.getByRole("button", { name: /send message$/i }));

    expect(await screen.findByText("Inactive users cannot be added")).toBeTruthy();
    expect(initial().value).toBe("keep this");
  });
});
