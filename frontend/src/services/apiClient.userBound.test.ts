import axios, { AxiosError, type InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiClient } from "./apiClient";
import { evidencePhotoService } from "./evidencePhotoService";

const originalAdapter = apiClient.defaults.adapter;
const token = (userId: number, suffix: string) => "header." + btoa(JSON.stringify({
  "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier": String(userId)
})) + "." + suffix;
const oldToken = token(7, "old");

beforeEach(() => {
  localStorage.setItem("microlims_user_id", "7");
  localStorage.setItem("microlims_token", oldToken);
  localStorage.setItem("microlims_refresh_token", "old-refresh");
});
afterEach(() => {
  apiClient.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
  localStorage.clear();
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

function simulateRefresh() {
  const response = deferred<{ data: { data: { token: string; refreshToken: string } } }>();
  const refresh = vi.spyOn(axios, "post").mockReturnValue(response.promise);
  const sent = vi.fn(async (config: InternalAxiosRequestConfig) => {
    if (config.headers.Authorization === "Bearer " + oldToken) {
      throw new AxiosError("Unauthorized", "ERR_BAD_REQUEST", config, null,
        { config, status: 401, statusText: "Unauthorized", data: {}, headers: {} });
    }
    return { config, status: 200, statusText: "OK", data: { data: { id: 11 } }, headers: {} };
  });
  apiClient.defaults.adapter = sent;
  return { refresh, sent, finish: (newToken: string) => response.resolve({ data: { data: { token: newToken, refreshToken: "new-refresh" } } }) };
}

it("coalesces two unbound 401s and replays both after a refresh even if storage rotated while waiting", async () => {
  const { refresh, sent, finish } = simulateRefresh();
  const both = Promise.all([apiClient.get("/first"), apiClient.get("/second")]);
  await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(2));
  expect(refresh).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("/auth/refresh"), { refreshToken: "old-refresh" });
  localStorage.setItem("microlims_refresh_token", "rotated-in-another-tab");
  const newToken = token(7, "new");
  finish(newToken);
  await expect(both).resolves.toHaveLength(2);
  expect(refresh).toHaveBeenCalledOnce();
  expect(sent.mock.calls.slice(2).map(([config]) => [config.url, config.headers.Authorization])).toEqual([
    ["/first", "Bearer " + newToken], ["/second", "Bearer " + newToken]
  ]);
  expect(localStorage.getItem("microlims_token")).toBe(newToken);
});

it.each([7, 8])("replays the bound photo only when the refreshed token belongs to its owner (user %i)", async (owner) => {
  const { refresh, sent, finish } = simulateRefresh();
  const upload = evidencePhotoService.upload({
    target: { targetType: "CountReading", targetId: 1 }, file: new Blob(["plate"]), fileName: "plate.jpg", expectedUserId: 7
  });
  const outcome = owner === 7 ? expect(upload).resolves.toMatchObject({ id: 11 }) : expect(upload).rejects.toMatchObject({ code: "ERR_CANCELED" });
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  const newToken = token(owner, "new");
  finish(newToken);
  await outcome;
  expect(sent).toHaveBeenCalledTimes(owner === 7 ? 2 : 1);
  if (owner === 7) expect(sent.mock.calls[1][0].headers.Authorization).toBe("Bearer " + newToken);
});
