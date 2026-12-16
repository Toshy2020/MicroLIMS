import { AxiosHeaders } from "axios";
import { act, cleanup, isInaccessible, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { Header } from "../../components/Header";
import { AuthProvider } from "../../contexts/AuthContext";
import { LiveProvider } from "../../contexts/LiveContext";
import { createFakeLiveConnection } from "../../contexts/testing/fakeLiveConnection";
import { apiClient } from "../../services/apiClient";
import { signInForTest } from "../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { ThemeModeProvider } from "../../theme/ThemeModeContext";
import { MyWorkPage } from "./MyWorkPage";
import type { MyWorkResponse } from "./myWorkTypes";

const adapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
  apiClient.defaults.adapter = adapter;
});

function work(identifier: string): MyWorkResponse {
  return {
    serverTimeUtc: "2026-11-14T09:00:00Z", timeZoneId: "UTC", unavailableSources: [],
    groups: [{
      key: "readyToRead", title: "Ready to read now", count: 1, lockedCount: 0, hasMore: false,
      items: [{
        key: "inc-1", groupKey: "readyToRead", identifier, title: "Read plate", dueAtUtc: "2026-11-14T08:00:00Z",
        urgency: "Overdue", locked: false,
        target: { type: "incubation-read", sampleId: 1, testOrderId: 11, incubationId: 21 }, actions: ["read"], lab: "MICRO"
      }]
    }]
  };
}

it("shows the Header offline notice and refetches My Work on reconnect before polling", async () => {
  const connection = createFakeLiveConnection();
  const workReads: unknown[] = [];
  let notificationReads = 0;
  let identifier = "SMP-BEFORE";
  apiClient.defaults.adapter = async config => {
    if (config.url === "/my-work") {
      workReads.push({ method: config.method, url: config.url, params: config.params,
        headers: { ...config.headers.toJSON() } });
    }
    if (config.url === "/dashboard/notifications") notificationReads++;
    const data = config.url === "/my-work" ? work(identifier)
      : config.url === "/messages/unread-count" ? { count: 0 } : [];
    return { config, status: 200, statusText: "OK", data: { data }, headers: new AxiosHeaders() };
  };
  signInForTest(19);
  localStorage.setItem("microlims_username", "analyst");
  vi.useFakeTimers();
  const schedule = vi.spyOn(globalThis, "setTimeout");
  const { unmount } = render(<PinnedLightTheme><MemoryRouter><AuthProvider><ThemeModeProvider>
    <LiveProvider connection={connection}>
      <Header onToggleSidebar={() => undefined} sidebarCollapsed={false} labCodes={[]} />
      <MyWorkPage />
    </LiveProvider>
  </ThemeModeProvider></AuthProvider></MemoryRouter></PinnedLightTheme>);
  await act(() => vi.advanceTimersByTimeAsync(0));

  expect(schedule).toHaveBeenCalledWith(expect.any(Function), 5_000);
  expect(isInaccessible(screen.getByRole("link", { name: /SMP-BEFORE/ }))).toBe(false);
  const expectedGet = { method: "get", url: "/my-work", params: undefined,
    headers: { Accept: "application/json, text/plain, */*", Authorization: "Bearer h.e30=.s" } };
  expect(workReads).toStrictEqual([expectedGet]);
  const offline = { name: "Live updates paused" };
  expect(screen.queryByRole("status", offline)).toBeNull();

  await act(async () => connection.triggerClose());
  expect(isInaccessible(screen.getByRole("status", offline))).toBe(false);
  expect(screen.queryByText(/up to date/i)).toBeNull();
  await act(async () => connection.triggerReconnecting());
  expect(screen.queryByRole("status", offline)).toBeNull();
  expect(screen.queryByText(/up to date/i)).toBeNull();
  expect(workReads).toStrictEqual([expectedGet]);

  identifier = "SMP-AFTER";
  await act(async () => connection.triggerReconnected());
  expect(workReads).toStrictEqual([expectedGet, expectedGet]);
  expect(isInaccessible(screen.getByRole("link", { name: /SMP-AFTER/ }))).toBe(false);
  expect(screen.queryByRole("link", { name: /SMP-BEFORE/ })).toBeNull();
  expect(screen.queryByRole("status", offline)).toBeNull();

  const readsBeforeUnmount = notificationReads;
  unmount();
  await act(() => vi.advanceTimersByTimeAsync(5_000));
  expect(notificationReads).toBe(readsBeforeUnmount);
});
