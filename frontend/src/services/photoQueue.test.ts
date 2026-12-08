import { AxiosError } from "axios";
import { openDB } from "idb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeDraft, resetDraftDb } from "./drafts/draftTestUtils";
import { draftStore } from "./drafts/draftStore";
import { evidencePhotoService, type PhotoTarget } from "./evidencePhotoService";
import { createPhotoQueue, isNetworkUploadError, photoQueue } from "./photoQueue";
import { apiClient } from "./apiClient";

const target: PhotoTarget = { targetType: "CountReading", targetId: 34 };
const file = new Blob(["plate"], { type: "image/jpeg" });
const enqueue = () => photoQueue.enqueue({
  userId: 7, target, file, fileName: "plate.jpg", contentType: file.type
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function signIn(userId: number) {
  localStorage.setItem("microlims_user_id", String(userId));
  localStorage.setItem("microlims_token", `session-${userId}`);
}

beforeEach(async () => {
  await resetDraftDb();
  signIn(7);
});
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("Queued_upload_after_approval_refused", async () => {
  const refusal = "This section has already been approved.";
  const upload = vi.spyOn(evidencePhotoService, "upload")
    .mockRejectedValueOnce(new AxiosError("offline", "ERR_NETWORK"))
    .mockRejectedValueOnce(Object.assign(new AxiosError("Conflict"), {
      response: { status: 409, data: { message: refusal } }
    }))
    .mockRejectedValueOnce(new AxiosError("offline again", "ERR_NETWORK"));
  const item = await enqueue();
  expect(await photoQueue.retryItem(7, item.id)).toBe("pending");
  expect(await photoQueue.listForTarget(7, target)).toMatchObject([{ state: "pending" }]);
  expect(await photoQueue.retryItem(7, item.id)).toBe("failed");
  expect(await photoQueue.listForTarget(7, target)).toMatchObject([{ state: "failed", rejectReason: refusal }]);
  expect(await photoQueue.retryItem(7, item.id)).toBe("failed");
  expect(await photoQueue.listForTarget(7, target)).toMatchObject([{ state: "failed", rejectReason: refusal }]);
  await photoQueue.flushForUser(7);
  expect(upload).toHaveBeenCalledTimes(3);
  await photoQueue.discardItem(7, item.id);
  expect(await photoQueue.listForTarget(7, target)).toEqual([]);
});

it("uploads an entry at most once across concurrent retries", async () => {
  const upload = vi.spyOn(evidencePhotoService, "upload").mockImplementation(async () => {
    throw new AxiosError("offline", "ERR_NETWORK");
  });
  const item = await enqueue();
  expect(await Promise.all([photoQueue.retryItem(7, item.id), photoQueue.retryItem(7, item.id)]))
    .toEqual(["pending", "pending"]);
  expect(upload).toHaveBeenCalledTimes(1);
});

it("upgrades a version-one tablet without losing its existing draft", async () => {
  const draft = makeDraft({ userId: 7, values: { colonies: "12" } });
  const legacy = await openDB("microlims-drafts", 1, {
    upgrade(db) {
      db.createObjectStore("drafts", { keyPath: "id" }).createIndex("byUser", "userId");
    }
  });
  await legacy.put("drafts", draft);
  legacy.close();

  const item = await enqueue();
  expect(await draftStore.get(7, draft.formKey, draft.recordKey)).toEqual(draft);
  expect(await photoQueue.listForUser(7)).toMatchObject([{ id: item.id, state: "pending" }]);
});

it("retains signed-out users’ photos and isolates them from the next user", async () => {
  const upload = vi.spyOn(evidencePhotoService, "upload").mockRejectedValue(new AxiosError("offline"));
  const item = await enqueue();
  localStorage.clear();
  await photoQueue.flushForUser(7);
  signIn(8);
  expect(await photoQueue.listForUser(8)).toEqual([]);
  expect(await photoQueue.listForUser(7)).toEqual([]);
  expect(await photoQueue.listForTarget(8, target)).toEqual([]);
  expect(await photoQueue.retryItem(8, item.id)).toBe("failed");
  await photoQueue.flushForUser(7);
  expect(upload).not.toHaveBeenCalled();
  signIn(7);
  expect(await photoQueue.listForUser(7)).toMatchObject([{ id: item.id, state: "pending" }]);
});

it("cancels a bound upload if the stored token belongs to a different user", async () => {
  const priorAdapter = apiClient.defaults.adapter;
  const adapter = vi.fn().mockResolvedValue({ data: { data: { id: 100 } } });
  const accessToken = (userId: number) => `header.${btoa(JSON.stringify({
    "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier": String(userId)
  }))}.signature`;
  apiClient.defaults.adapter = adapter;
  try {
    localStorage.setItem("microlims_token", accessToken(8));
    const upload = { target, file, fileName: "plate.jpg", expectedUserId: 7 };
    await expect(evidencePhotoService.upload(upload)).rejects.toMatchObject({ code: "ERR_CANCELED" });
    expect(adapter).not.toHaveBeenCalled();
    localStorage.setItem("microlims_token", accessToken(7));
    await expect(evidencePhotoService.upload(upload)).resolves.toMatchObject({ id: 100 });
    expect(adapter).toHaveBeenCalledOnce();
  } finally {
    apiClient.defaults.adapter = priorAdapter;
  }
});

it.each([400, 403, 409, 422, 500, 503])("treats HTTP %i as a refusal even while offline", (status) => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const error = Object.assign(new AxiosError("Network failure"), { response: { status } });
  expect(isNetworkUploadError(error)).toBe(false);
});

it("uses an origin-wide lock for independent queue instances sharing IndexedDB", async () => {
  const held = new Set<string>();
  const request = vi.fn(async <T,>(name: string, _options: LockOptions, callback: (lock: Lock | null) => Promise<T>) => {
    if (held.has(name)) return callback(null);
    held.add(name);
    try {
      return await callback({ name, mode: "exclusive" });
    } finally {
      held.delete(name);
    }
  });
  const oldLocks = Object.getOwnPropertyDescriptor(navigator, "locks");
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
  const blocked = deferred<never>();
  const upload = vi.spyOn(evidencePhotoService, "upload").mockReturnValue(blocked.promise);
  const item = await enqueue();
  const secondTab = createPhotoQueue();
  const first = photoQueue.retryItem(7, item.id);
  try {
    await vi.waitFor(() => expect(upload).toHaveBeenCalledOnce());
    const second = secondTab.retryItem(7, item.id);
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(await second).toBe("pending");
    expect(upload).toHaveBeenCalledOnce();
  } finally {
    blocked.reject(new AxiosError("offline", "ERR_NETWORK"));
    await first;
    if (oldLocks) Object.defineProperty(navigator, "locks", oldLocks);
    else Reflect.deleteProperty(navigator, "locks");
  }
});

it("does not recreate a discarded row when its in-flight upload is refused", async () => {
  const blocked = deferred<never>();
  const upload = vi.spyOn(evidencePhotoService, "upload").mockReturnValue(blocked.promise);
  const item = await enqueue();
  const retry = photoQueue.retryItem(7, item.id);
  await vi.waitFor(() => expect(upload).toHaveBeenCalledOnce());
  await photoQueue.discardItem(7, item.id);
  blocked.reject(Object.assign(new AxiosError("Conflict"), { response: { status: 409, data: { message: "Already saved" } } }));
  expect(await retry).toBe("failed");
  expect(await photoQueue.listForUser(7)).toEqual([]);
});

it("keeps pending and failed entries unchanged when apiClient cancels a mismatched-user upload", async () => {
  const priorAdapter = apiClient.defaults.adapter;
  const adapter = vi.fn().mockRejectedValue(Object.assign(new AxiosError("Conflict"), {
    response: { status: 409, data: { message: "Section already approved." } }
  }));
  const accessToken = (userId: number) => `header.${btoa(JSON.stringify({
    "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier": String(userId)
  }))}.signature`;
  // fake-indexeddb's structured clone strips jsdom's Blob brand; stub FormData.append so the real upload -> apiClient path runs.
  vi.spyOn(FormData.prototype, "append").mockImplementation(() => undefined);
  apiClient.defaults.adapter = adapter;
  try {
    const pendingItem = await enqueue();
    const failedItem = await enqueue();
    localStorage.setItem("microlims_token", accessToken(7));
    expect(await photoQueue.retryItem(7, failedItem.id)).toBe("failed");
    expect(adapter).toHaveBeenCalledTimes(1);

    // Refresh rotated token to user 8 while microlims_user_id is still 7: apiClient cancels the bound upload.
    localStorage.setItem("microlims_token", accessToken(8));
    expect(await photoQueue.retryItem(7, pendingItem.id)).toBe("pending");
    expect(await photoQueue.retryItem(7, failedItem.id)).toBe("failed");
    expect(adapter).toHaveBeenCalledTimes(1);

    const stored = await photoQueue.listForTarget(7, target);
    expect(stored.find((entry) => entry.id === pendingItem.id)).toMatchObject({
      state: "pending"
    });
    expect(stored.find((entry) => entry.id === pendingItem.id)?.rejectReason).toBeUndefined();
    expect(stored.find((entry) => entry.id === failedItem.id)).toMatchObject({
      state: "failed",
      rejectReason: "Section already approved."
    });
  } finally {
    apiClient.defaults.adapter = priorAdapter;
  }
});
