import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClient } from "../../services/apiClient";
import { fakeServer, renderMessages } from "./messagesTestUtils";

// Pins every HTTP request the message screen sends.
vi.mock("../../services/apiClient", () => ({
  apiClient: { get: vi.fn(), post: vi.fn() }
}));

beforeEach(() => {
  Element.prototype.scrollIntoView = () => undefined;
  fakeServer();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

const listCalls = () => vi.mocked(apiClient.get).mock.calls.filter(([url]) => url === "/messages/conversations").length;

describe("message requests", () => {
  it("lists, opens a conversation (messages then mark read) and sends", async () => {
    const user = userEvent.setup();
    renderMessages();

    await screen.findByText("Hello from thread 1");
    expect(apiClient.get).toHaveBeenCalledWith("/messages/conversations");
    expect(apiClient.get).toHaveBeenCalledWith("/messages/conversations/1/messages", { params: { take: 50 } });
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith("/messages/conversations/1/read"));

    await user.click(screen.getByText("Bob Reed"));
    await screen.findByText("Hello from thread 2");
    expect(apiClient.get).toHaveBeenCalledWith("/messages/conversations/2/messages", { params: { take: 50 } });
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith("/messages/conversations/2/read"));

    await user.type(screen.getByRole("textbox", { name: "Message" }), "  see you  {Enter}");
    await waitFor(() =>
      expect(apiClient.post).toHaveBeenCalledWith("/messages/conversations/2/messages", { content: "see you" })
    );
    expect(await screen.findByText("see you", { selector: "p" })).toBeTruthy();
  });

  it.each([false, true])("creates a conversation (group: %s) from the directory", async (isGroup) => {
    const user = userEvent.setup();
    renderMessages();
    await screen.findByText("Hello from thread 1");

    await user.click(screen.getByRole("button", { name: /new message/i }));
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledWith("/users/directory"));
    if (isGroup) {
      await user.click(screen.getByRole("radio", { name: /group conversation/i }));
      await user.type(screen.getByRole("textbox", { name: /group title/i }), " Bench ");
    }
    await user.click(screen.getByRole("combobox", { name: /select (recipient|participants)/i }));
    await user.click(await screen.findByRole("option", { name: /bob reed/i }));
    await user.type(screen.getByRole("textbox", { name: /initial message/i }), " hi ");
    await user.click(screen.getByRole("button", { name: /send message$/i }));

    await waitFor(() =>
      expect(apiClient.post).toHaveBeenCalledWith("/messages/conversations", {
        title: isGroup ? "Bench" : null,
        isGroup,
        participantUserIds: [9],
        initialMessage: "hi"
      })
    );
  });

  it("refetches the list and the open thread on a messages signal", async () => {
    const connection = renderMessages();
    await screen.findByText("Hello from thread 1");
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith("/messages/conversations/1/read"));
    await act(() => new Promise((done) => setTimeout(done, 1100)));
    const lists = listCalls();
    vi.mocked(apiClient.get).mockClear();
    vi.mocked(apiClient.post).mockClear();

    await act(async () => connection.emitSignal({ kind: "messages", key: "user:7" }));

    expect(lists).toBeGreaterThan(0);
    await waitFor(() => expect(listCalls()).toBeGreaterThan(0));
    expect(apiClient.get).toHaveBeenCalledWith("/messages/conversations/1/messages", { params: { take: 50 } });
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith("/messages/conversations/1/read"));
  });
});
