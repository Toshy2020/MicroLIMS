import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../../services/apiClient";
import { installAdapter, makeChallenge, makeEvaluation } from "../media/mediaTestHarness";
import { OVERDUE_MAX_MS, useEvaluationRecord } from "./useEvaluationRecord";

const originalAdapter = apiClient.defaults.adapter;

afterEach(() => {
  cleanup();
  apiClient.defaults.adapter = originalAdapter;
  vi.useRealTimers();
});

describe("useEvaluationRecord when the reading time has passed and the server still says not ready (B6)", () => {
  it("asks again after 5, 10, 20, 40, then every 60 s, and stops once ready", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-29T10:00:00Z"));
    let ready = false;
    const at: number[] = [];
    const start = Date.now();
    installAdapter(() => {
      at.push(Math.round((Date.now() - start) / 1000));
      return makeEvaluation([
        makeChallenge({
          incubation: { id: 1, startedAt: "2026-12-27T08:00:00Z", expectedReadingAt: "2026-12-29T08:00:00Z" },
          earliestReadingAt: "2026-12-29T08:00:00Z",
          isReadyToRead: ready
        } as unknown as Parameters<typeof makeChallenge>[0])
      ]);
    });

    const { result, unmount } = renderHook(() => useEvaluationRecord(41));
    for (let i = 0; i < 2000; i++) await act(() => vi.advanceTimersByTimeAsync(100));
    expect(at).toEqual([0, 5, 15, 35, 75, 135, 195]);
    expect(OVERDUE_MAX_MS).toBe(60_000);

    ready = true;
    for (let i = 0; i < 700; i++) await act(() => vi.advanceTimersByTimeAsync(100));
    expect(result.current.evaluation?.challenges[0].isReadyToRead).toBe(true);
    const stopped = at.length;
    for (let i = 0; i < 2000; i++) await act(() => vi.advanceTimersByTimeAsync(100));
    expect(at).toHaveLength(stopped);
    unmount();
  });

  it("stops asking when the user leaves", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-29T10:00:00Z"));
    const requests = installAdapter(() =>
      makeEvaluation([
        makeChallenge({
          incubation: { id: 1, startedAt: "2026-12-27T08:00:00Z", expectedReadingAt: "2026-12-29T08:00:00Z" },
          isReadyToRead: false
        } as unknown as Parameters<typeof makeChallenge>[0])
      ])
    );
    const { unmount } = renderHook(() => useEvaluationRecord(41));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    unmount();
    await act(() => vi.advanceTimersByTimeAsync(300_000));
    expect(requests).toHaveLength(1);
  });
});
