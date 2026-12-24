import { StrictMode, type ReactNode } from "react";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { LiveProvider } from "../../contexts/LiveContext";
import { createFakeLiveConnection } from "../../contexts/testing/fakeLiveConnection";
import { apiClient } from "../../services/apiClient";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { MessagesPage } from "./MessagesPage";

// Shared fixtures for the message screen tests. Only the network boundary (apiClient) is
// replaced; each test file declares that mock itself.
export const ME = 7;

const person = (userId: number, fullName: string) => ({
  userId,
  fullName,
  username: fullName.split(" ")[0].toLowerCase(),
  jobTitle: null,
  roleName: "Analyst"
});

export const message = (id: number, conversationId: number, content: string, senderUserId = 8, senderName = "Alice Stone") => ({
  id,
  conversationId,
  senderUserId,
  senderName,
  content,
  createdAt: "2026-11-15T08:30:00Z"
});

export const conversation = (id: number, name: string, otherId: number, unreadCount = 0) => ({
  id,
  title: name,
  isGroup: false,
  createdByUserId: ME,
  lastMessageAt: "2026-11-15T08:30:00Z",
  participants: [person(ME, "Me Myself"), person(otherId, name)],
  lastMessage: null,
  unreadCount
});

export const directory = [
  { id: 8, fullName: "Alice Stone", username: "alice", jobTitle: null, roleName: "Analyst", isActive: true },
  { id: 9, fullName: "Bob Reed", username: "bob", jobTitle: null, roleName: "Reviewer", isActive: true }
];

export const envelope = (data: unknown) => Promise.resolve({ data: { data } });

export const serverError = (text: string) =>
  Promise.reject(Object.assign(new Error("Request failed"), { response: { data: { message: text } } }));

export function deferred() {
  let resolve: (data: unknown) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise((res, rej) => {
    resolve = (data) => res({ data: { data } });
    reject = rej;
  });
  return { promise, resolve, reject };
}

export interface Server {
  conversations: () => unknown;
  messages: (conversationId: number) => unknown;
  send: (conversationId: number, content: string) => unknown;
  read: (conversationId: number) => unknown;
  create: () => unknown;
}

export function fakeServer(): Server {
  const server: Server = {
    conversations: () => envelope([conversation(1, "Alice Stone", 8), conversation(2, "Bob Reed", 9)]),
    messages: (id) => envelope([message(id * 100, id, `Hello from thread ${id}`)]),
    send: (id, content) => envelope(message(id * 100 + 1, id, content, ME, "Me Myself")),
    read: () => envelope(null),
    create: () => envelope(conversation(3, "Carol Vane", 10))
  };

  vi.mocked(apiClient.get).mockImplementation(((url: string) => {
    if (url === "/messages/conversations") return server.conversations();
    if (url === "/users/directory") return envelope(directory);
    const thread = /^\/messages\/conversations\/(\d+)\/messages$/.exec(url);
    if (thread) return server.messages(Number(thread[1]));
    return Promise.reject(new Error(`unexpected GET ${url}`));
  }) as typeof apiClient.get);

  vi.mocked(apiClient.post).mockImplementation(((url: string, body?: { content: string }) => {
    if (url === "/messages/conversations") return server.create();
    const sent = /^\/messages\/conversations\/(\d+)\/messages$/.exec(url);
    if (sent) return server.send(Number(sent[1]), body?.content ?? "");
    const read = /^\/messages\/conversations\/(\d+)\/read$/.exec(url);
    if (read) return server.read(Number(read[1]));
    return Promise.reject(new Error(`unexpected POST ${url}`));
  }) as typeof apiClient.post);

  return server;
}

// strict: React runs every effect twice, so the thread loads twice at the same moment.
export function renderMessages(connection = createFakeLiveConnection(), strict = false) {
  localStorage.setItem("microlims_token", "h.e30=.s");
  localStorage.setItem("microlims_user_id", String(ME));
  const page: ReactNode = (
    <PinnedLightTheme>
      <AuthProvider>
        <LiveProvider connection={connection}>
          <MemoryRouter>
            <MessagesPage />
          </MemoryRouter>
        </LiveProvider>
      </AuthProvider>
    </PinnedLightTheme>
  );
  render(strict ? <StrictMode>{page}</StrictMode> : page);
  return connection;
}
