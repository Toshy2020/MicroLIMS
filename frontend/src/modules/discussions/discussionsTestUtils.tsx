import { StrictMode } from "react";
import { render } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, type RouteObject } from "react-router-dom";
import { vi } from "vitest";
import { AuthProvider } from "../../contexts/AuthContext";
import { apiClient } from "../../services/apiClient";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { DiscussionDetailPage } from "./DiscussionDetailPage";
import { DiscussionsFeedPage } from "./DiscussionsFeedPage";

// Shared fixtures for the discussion screen tests. Only the network boundary (apiClient) is
// replaced; each test file declares that mock itself.
export const ME = 7;

export const comment = (id: number, postId: number, content: string, authorUserId = ME, authorName = "Me Myself") => ({
  id,
  version: 30 + id,
  postId,
  authorUserId,
  authorName,
  authorRole: "Analyst",
  content,
  isEdited: false,
  createdAt: "2026-11-15T08:30:00Z"
});

export const attachment = {
  id: 5,
  fileName: "sop.pdf",
  fileExtension: ".pdf",
  contentType: "application/pdf",
  fileSizeBytes: 2048,
  uploadedAt: "2026-11-15T08:30:00Z"
};

export const detail = (id: number, overrides: Record<string, unknown> = {}) => ({
  id,
  version: id * 10,
  title: `Post ${id} title`,
  content: `Body of post ${id}`,
  // The server answers with the name of the category, not its number.
  category: "Water",
  categoryName: "Water",
  authorUserId: ME,
  authorName: "Me Myself",
  authorRole: "Analyst",
  isImportant: false,
  currentVersion: 1,
  isEdited: false,
  createdAt: "2026-11-15T08:30:00Z",
  attachments: [attachment],
  comments: [comment(1, id, "My own comment"), comment(2, id, "Alice comment", 8, "Alice Stone")],
  versionCount: 0,
  ...overrides
});

export const summary = (id: number, overrides: Record<string, unknown> = {}) => ({
  ...detail(id),
  contentPreview: `Preview of post ${id}`,
  commentCount: 2,
  attachmentCount: 1,
  ...overrides
});

export const paged = (items: unknown[], totalCount = items.length, totalPages = 1) => ({
  items,
  totalCount,
  pageNumber: 1,
  pageSize: 15,
  totalPages
});

export const envelope = (data: unknown) => Promise.resolve({ data: { data } });

export const serverError = (text: string, status = 400) =>
  Promise.reject(Object.assign(new Error("Request failed"), { response: { status, data: { message: text } } }));

export function deferred() {
  let resolve: (data: unknown) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise((res, rej) => {
    resolve = (data) => res({ data: { data } });
    reject = rej;
  });
  return { promise, resolve, reject };
}

export type FeedParams = Record<string, unknown>;

export interface Server {
  feed: (params: FeedParams) => unknown;
  post: (id: number) => unknown;
  history: (id: number) => unknown;
  download: (id: number, attachmentId: number) => unknown;
  create: (form: FormData) => unknown;
  addComment: (id: number, content: string) => unknown;
  updatePost: (id: number, body: unknown) => unknown;
  updateComment: (id: number, commentId: number, content: string) => unknown;
  important: (id: number) => unknown;
  remove: (url: string) => unknown;
}

export function fakeServer(): Server {
  const server: Server = {
    feed: () => envelope(paged([summary(1), summary(2)])),
    post: (id) => envelope(detail(id)),
    history: () => envelope([]),
    download: () => Promise.resolve({ data: "file" }),
    create: () => envelope(detail(3)),
    addComment: (id, content) => envelope(comment(99, id, content)),
    updatePost: (id, body) => envelope(detail(id, { ...(body as object), version: id * 10 + 1, currentVersion: 2, isEdited: true })),
    updateComment: (id, commentId, content) => envelope({ ...comment(commentId, id, content), version: 40 + commentId, isEdited: true }),
    important: () => envelope({ isImportant: true }),
    remove: () => envelope(null)
  };

  vi.mocked(apiClient.get).mockImplementation(((url: string, config?: { params?: FeedParams }) => {
    if (url === "/discussions") return server.feed(config?.params ?? {});
    const history = /^\/discussions\/(\d+)\/history$/.exec(url);
    if (history) return server.history(Number(history[1]));
    const file = /^\/discussions\/(\d+)\/attachments\/(\d+)\/download$/.exec(url);
    if (file) return server.download(Number(file[1]), Number(file[2]));
    const one = /^\/discussions\/(\d+)$/.exec(url);
    if (one) return server.post(Number(one[1]));
    return Promise.reject(new Error(`unexpected GET ${url}`));
  }) as typeof apiClient.get);

  vi.mocked(apiClient.post).mockImplementation(((url: string, body: unknown) => {
    if (url === "/discussions") return server.create(body as FormData);
    const added = /^\/discussions\/(\d+)\/comments$/.exec(url);
    if (added) return server.addComment(Number(added[1]), (body as { content: string }).content);
    return Promise.reject(new Error(`unexpected POST ${url}`));
  }) as typeof apiClient.post);

  vi.mocked(apiClient.put).mockImplementation(((url: string, body: unknown) => {
    const edited = /^\/discussions\/(\d+)\/comments\/(\d+)$/.exec(url);
    if (edited) return server.updateComment(Number(edited[1]), Number(edited[2]), (body as { content: string }).content);
    const one = /^\/discussions\/(\d+)$/.exec(url);
    if (one) return server.updatePost(Number(one[1]), body);
    return Promise.reject(new Error(`unexpected PUT ${url}`));
  }) as typeof apiClient.put);

  vi.mocked(apiClient.patch).mockImplementation(((url: string) => {
    const marked = /^\/discussions\/(\d+)\/important$/.exec(url);
    if (marked) return server.important(Number(marked[1]));
    return Promise.reject(new Error(`unexpected PATCH ${url}`));
  }) as typeof apiClient.patch);

  vi.mocked(apiClient.delete).mockImplementation(((url: string) => server.remove(url)) as typeof apiClient.delete);

  return server;
}

const ROUTES: RouteObject[] = [
  { path: "/discussions", element: <DiscussionsFeedPage /> },
  { path: "/discussions/:id", element: <DiscussionDetailPage /> },
  { path: "/elsewhere", element: <p>Elsewhere</p> }
];

// strict: React runs every effect twice, so every load happens twice at the same moment.
export function renderAt(path: string, strict = false) {
  localStorage.setItem("microlims_token", "h.e30=.s");
  localStorage.setItem("microlims_user_id", String(ME));
  localStorage.setItem("microlims_permissions", "[]");
  const router = createMemoryRouter(ROUTES, { initialEntries: [path] });
  const page = (
    <PinnedLightTheme>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </PinnedLightTheme>
  );
  render(strict ? <StrictMode>{page}</StrictMode> : page);
  return router;
}
