import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiClient } from "../services/apiClient";
import { startNewLabsSession } from "./myLabsCache";
import { useSignatureMeaning } from "./useSignatureMeaning";

const response = { data: { data: { SystemSettingChanged: "System setting changed" } } };

function pendingResponse() {
  let resolve!: (value: typeof response) => void;
  const promise = new Promise<typeof response>(complete => { resolve = complete; });
  return { promise, resolve };
}

beforeEach(() => { startNewLabsSession(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("shares an in-flight request and reuses the completed catalogue within the session", async () => {
  const pending = pendingResponse();
  const get = vi.spyOn(apiClient, "get").mockReturnValue(pending.promise);
  const first = renderHook(() => useSignatureMeaning("SystemSettingChanged"));
  const second = renderHook(() => useSignatureMeaning("SystemSettingChanged"));
  expect(first.result.current.loading).toBe(true);
  expect(get).toHaveBeenCalledTimes(1);
  first.unmount();
  expect(get.mock.calls[0][1]?.signal?.aborted).toBe(false);
  await act(async () => pending.resolve(response));
  expect(second.result.current).toEqual({ text: "System setting changed", loading: false, error: false });
  second.unmount();
  const later = renderHook(() => useSignatureMeaning("SystemSettingChanged"));
  expect(later.result.current.text).toBe("System setting changed");
  expect(get).toHaveBeenCalledTimes(1);
});

it("aborts when the final reader leaves and ignores its late response", async () => {
  const pending = pendingResponse();
  const get = vi.spyOn(apiClient, "get").mockReturnValueOnce(pending.promise).mockRejectedValueOnce(new Error("Unavailable"))
    .mockResolvedValueOnce(response);
  const first = renderHook(() => useSignatureMeaning("SystemSettingChanged"));
  first.unmount();
  expect(get.mock.calls[0][1]?.signal?.aborted).toBe(true);
  const second = renderHook(() => useSignatureMeaning("SystemSettingChanged"));
  await waitFor(() => expect(second.result.current.error).toBe(true));
  await act(async () => pending.resolve(response));
  expect(second.result.current.text).toBeUndefined();
  const retry = renderHook(() => useSignatureMeaning("SystemSettingChanged"));
  await waitFor(() => expect(retry.result.current.text).toBe("System setting changed"));
  expect(second.result.current.text).toBe("System setting changed");
  expect(get).toHaveBeenCalledTimes(3);
});
