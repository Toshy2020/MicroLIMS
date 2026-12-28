import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { apiClient } from "../../services/apiClient";
import { formatLabDate, formatLabTime } from "../../utils/formatDate";
import { envelope, fakeServer, ME, message, renderMessages, type Server } from "./messagesTestUtils";

vi.mock("../../services/apiClient", () => ({
  apiClient: { get: vi.fn(), post: vi.fn() }
}));

let server: Server;
const originalMatchMedia = window.matchMedia;
const scrollTo = vi.fn();

beforeEach(() => {
  server = fakeServer();
  Element.prototype.scrollTo = scrollTo;
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
  window.matchMedia = originalMatchMedia;
});

const row = (name: string) => screen.getByRole("button", { name: new RegExp(name) });
const box = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
const signal = async (connection: ReturnType<typeof renderMessages>) => {
  await act(async () => connection.emitSignal({ kind: "messages", key: "user:7" }));
};
const sends = () => vi.mocked(apiClient.post).mock.calls.filter(([url]) => url === "/messages/conversations/1/messages");

async function open() {
  const connection = renderMessages();
  await screen.findByText("Hello from thread 1");
  return connection;
}

// A phone-width screen: every max-width query matches.
function phone() {
  window.matchMedia = ((query: string) => ({
    matches: query.includes("max-width"),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false
  })) as typeof window.matchMedia;
}

describe("messages page structure", () => {
  it("has one h1, named regions, a labelled log and marks the open conversation", async () => {
    const user = userEvent.setup();
    await open();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("region", { name: "Conversations" })).toBeTruthy();
    const thread = screen.getByRole("region", { name: "Conversation with Alice Stone" });
    expect(within(thread).getByRole("log", { name: "Messages with Alice Stone" })).toBeTruthy();
    expect(row("Alice Stone").getAttribute("aria-current")).toBe("true");
    expect(row("Bob Reed").getAttribute("aria-current")).toBeNull();

    await user.click(row("Bob Reed"));
    expect(row("Bob Reed").getAttribute("aria-current")).toBe("true");
  });

  it("names the sender of every message, shows the day once per day and the time with its zone", async () => {
    server.messages = () =>
      envelope([
        { ...message(1, 1, "first day"), createdAt: "2026-11-10T12:00:00Z" },
        { ...message(2, 1, "mine", ME, "Me Myself"), createdAt: "2026-11-15T12:00:00Z" },
        { ...message(3, 1, "same day"), createdAt: "2026-11-15T12:05:00Z" }
      ]);
    renderMessages();
    const log = await screen.findByRole("log");
    await within(log).findByText("first day");

    const items = within(log).getAllByRole("listitem");
    expect(items[0].textContent).toContain("Alice Stone");
    expect(items[1].textContent).toContain("You");
    expect(items[2].textContent).toContain("Alice Stone");
    expect(within(log).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
      formatLabDate("2026-11-10T12:00:00Z"),
      formatLabDate("2026-11-15T12:00:00Z")
    ]);
    expect(within(items[1]).getByText(formatLabTime("2026-11-15T12:00:00Z"))).toBeTruthy();
    expect(formatLabTime("2026-11-15T12:00:00Z")).toMatch(/^\d{2}:\d{2} \S+/);
  });

  it("announces a newly arrived message without moving focus", async () => {
    const connection = await open();
    box().focus();
    const announced = () => screen.queryAllByRole("status").map((s) => s.textContent).join(" ");
    expect(announced()).not.toContain("Hello from thread 1");

    server.messages = () => envelope([message(100, 1, "Hello from thread 1"), message(101, 1, "are you there")]);
    await signal(connection);
    await waitFor(() => expect(announced()).toContain("New message from Alice Stone: are you there"));
    expect(document.activeElement).toBe(box());
  });
});

describe("keyboard sending", () => {
  it("explains the keys, keeps Shift+Enter as a new line and ignores composition Enter", async () => {
    const user = userEvent.setup();
    await open();
    expect(screen.getByText("Press Enter to send, Shift+Enter for a new line.")).toBeTruthy();

    await user.type(box(), "one{Shift>}{Enter}{/Shift}two");
    expect(box().value).toBe("one\ntwo");
    act(() => {
      box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }));
    });
    expect(sends()).toHaveLength(0);

    await user.type(box(), "{Enter}");
    await waitFor(() => expect(sends()).toHaveLength(1));
    expect(sends()[0][1]).toEqual({ content: "one\ntwo" });
  });
});

describe("following the thread", () => {
  const scrolledUp = () => {
    const log = screen.getByRole("log");
    Object.defineProperty(log, "scrollHeight", { configurable: true, value: 1000 });
    Object.defineProperty(log, "clientHeight", { configurable: true, value: 200 });
    log.scrollTop = 100;
    act(() => {
      log.dispatchEvent(new Event("scroll", { bubbles: true }));
    });
  };

  it("scrolls on opening, not on a refresh while the reader is higher up, and again on their own send", async () => {
    const user = userEvent.setup();
    const connection = await open();
    expect(scrollTo).toHaveBeenCalledTimes(1);
    scrolledUp();

    server.messages = () => envelope([message(100, 1, "Hello from thread 1"), message(101, 1, "newer")]);
    await signal(connection);
    await screen.findByText("newer");
    expect(scrollTo).toHaveBeenCalledTimes(1);

    server.send = () => envelope(message(102, 1, "my reply", ME, "Me Myself"));
    await user.type(box(), "my reply{Enter}");
    await screen.findByText("my reply", { selector: "p" });
    await waitFor(() => expect(scrollTo).toHaveBeenCalledTimes(2));
  });

  it("does not animate when reduced motion is asked for", async () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes("reduce"),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined
    })) as unknown as typeof window.matchMedia;
    const connection = await open();
    server.messages = () => envelope([message(100, 1, "Hello from thread 1"), message(101, 1, "newer")]);
    await signal(connection);
    await screen.findByText("newer");
    await waitFor(() => expect(scrollTo).toHaveBeenCalledTimes(2));
    expect(scrollTo.mock.calls[1][0]).toMatchObject({ behavior: "auto" });
  });
});

describe("phone width", () => {
  it("shows the list first, opens nothing by itself, and moves focus there and back", async () => {
    phone();
    const user = userEvent.setup();
    renderMessages();
    await screen.findByRole("button", { name: /Alice Stone/ });
    await act(() => new Promise((done) => setTimeout(done, 30)));
    expect(screen.queryByRole("log")).toBeNull();
    expect(apiClient.post).not.toHaveBeenCalled();

    await user.click(row("Bob Reed"));
    await screen.findByText("Hello from thread 2");
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "Bob Reed" }));

    await user.click(screen.getByRole("button", { name: "Back to conversations" }));
    await waitFor(() => expect(document.activeElement).toBe(row("Bob Reed")));
    expect(screen.queryByRole("log")).toBeNull();
  });
});
