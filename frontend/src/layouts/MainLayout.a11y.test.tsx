import { lazy, Suspense, useEffect, useRef, useState, type ComponentType } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Button, Dialog, DialogContent, DialogTitle, Drawer } from "@mui/material";
import { MemoryRouter, Route, Routes, useNavigate, useSearchParams } from "react-router-dom";
import { AuthProvider } from "../contexts/AuthContext";
import { LoadingSpinner } from "../components/LoadingSpinner";
import { PageHeader } from "../components/PageHeader";
import { clearCachedLabs } from "../hooks/myLabsCache";
import { resetSharedMyLabsRequests } from "../hooks/useMyLabs";
import { resetUiStateCache } from "../hooks/useUiState";
import { tourStateKey } from "../modules/help/tour/tourSteps";
import { WHATS_NEW_STATE_KEY } from "../modules/help/whatsNew/releaseNotes";
import { apiClient } from "../services/apiClient";
import { BenchModeProvider } from "../theme/BenchModeContext";
import { ThemeModeProvider } from "../theme/ThemeModeContext";
import { MainLayout } from "./MainLayout";

vi.mock("../services/apiClient", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn()
  }
}));

const originalMatchMedia = window.matchMedia;

function setMediaMatcher(matcher: (query: string) => boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: matcher(query),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn()
  })) as unknown as typeof window.matchMedia;
}

function seedSession() {
  const payload = btoa(
    JSON.stringify({
      "http://schemas.microsoft.com/ws/2008/06/identity/claims/role": "SectionHead",
      permission: "Samples.View"
    })
  );
  localStorage.setItem("microlims_token", `h.${payload}.s`);
  localStorage.setItem("microlims_username", "sec.head");
  localStorage.setItem("microlims_full_name", "Section Head");
}

function mockBoundaryResponses() {
  vi.mocked(apiClient.get).mockImplementation((url: string) => {
    if (url.includes("/auth/mfa/status")) {
      return Promise.resolve({
        data: {
          data: {
            enrolled: true,
            type: "AuthenticatorApp",
            confirmedAt: null,
            recoveryCodesRemaining: 0,
            required: false,
            enrolmentDueAt: null,
            trustedDevices: []
          }
        }
      });
    }
    if (url.includes("/me/ui-state")) {
      return Promise.resolve({
        data: {
          data: {
            [tourStateKey("SectionHead")]: "completed",
            [WHATS_NEW_STATE_KEY]: __APP_VERSION__
          }
        }
      });
    }
    if (url.includes("/messages/unread-count")) {
      return Promise.resolve({ data: { data: { unreadCount: 0 } } });
    }
    if (url.includes("/my-work/summary")) {
      return Promise.resolve({
        data: { data: { total: 0, overdue: 0, now: 0, complete: false } }
      });
    }
    if (url.includes("/search/global")) {
      return Promise.resolve({
        data: {
          data: {
            query: "rep",
            totalMatches: 1,
            categories: [
              {
                categoryName: "Reports",
                count: 1,
                items: [
                  {
                    id: 1,
                    entityType: "Report",
                    title: "Monthly QC Report",
                    subtitle: "Report",
                    status: "Approved",
                    matchedField: "Title",
                    matchedValue: "Monthly QC Report",
                    badgeColor: "info",
                    navigationTarget: "/reports"
                  }
                ]
              }
            ],
            executionTimeMs: 5
          }
        }
      });
    }
    return Promise.resolve({ data: { data: [] } });
  });
  vi.mocked(apiClient.post).mockResolvedValue({ data: { data: {} } });
}

function DashboardView() {
  return <PageHeader title="Dashboard" />;
}

function ReportsView() {
  const [searchParams, setSearchParams] = useSearchParams();
  const filter = searchParams.get("filter") ?? "all";
  return (
    <div>
      <PageHeader title="Reports" />
      <p>Filter: {filter}</p>
      <button type="button" onClick={() => setSearchParams({ filter: "overdue" })}>
        Apply filter
      </button>
    </div>
  );
}

function PersistentDialogHarness() {
  const navigate = useNavigate();
  return (
    <>
      <Routes>
        <Route element={<MainLayout />}>
          <Route path="/dashboard" element={<DashboardView />} />
          <Route path="/reports" element={<ReportsView />} />
        </Route>
      </Routes>
      <Dialog open onClose={() => {}}>
        <DialogTitle>Review Confirmation</DialogTitle>
        <DialogContent>
          <Button type="button" autoFocus onClick={() => navigate("/reports")}>
            Navigate while open
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}

function PersistentModalDrawerHarness() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(true);
  const [drawerContainer, setDrawerContainer] = useState<HTMLDivElement | null>(null);
  return (
    <>
      <div>
        <Routes>
          <Route element={<MainLayout />}>
            <Route path="/dashboard" element={<DashboardView />} />
            <Route path="/reports" element={<ReportsView />} />
          </Route>
        </Routes>
      </div>
      <div ref={setDrawerContainer} />
      {drawerContainer && (
        <Drawer
          anchor="right"
          open={open}
          onClose={() => setOpen(false)}
          container={drawerContainer}
        >
          <div style={{ padding: 16 }}>
            <Button type="button" autoFocus onClick={() => navigate("/reports")}>
              Navigate inside modal drawer
            </Button>
          </div>
        </Drawer>
      )}
    </>
  );
}

function ReusedHeadingView({ headingNode, body }: { headingNode: HTMLHeadingElement; body?: string }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const host = hostRef.current;
    if (host) {
      host.appendChild(headingNode);
    }
  }, [headingNode]);
  return (
    <div ref={hostRef}>
      {body && <p>{body}</p>}
    </div>
  );
}

function renderAppShell(options?: {
  initialEntry?: string;
  reportsElement?: React.ReactNode;
  dashboardElement?: React.ReactNode;
  myWorkElement?: React.ReactNode;
}) {
  seedSession();
  return render(
    <BenchModeProvider>
      <ThemeModeProvider>
        <AuthProvider>
          <MemoryRouter initialEntries={[options?.initialEntry ?? "/dashboard"]}>
            <Routes>
              <Route element={<MainLayout />}>
                <Route path="/dashboard" element={options?.dashboardElement ?? <DashboardView />} />
                <Route path="/reports" element={options?.reportsElement ?? <ReportsView />} />
                <Route path="/my-work" element={options?.myWorkElement ?? <div>My Work Queue</div>} />
              </Route>
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </ThemeModeProvider>
    </BenchModeProvider>
  );
}

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  setMediaMatcher(() => false);
  clearCachedLabs();
  resetSharedMyLabsRequests();
  resetUiStateCache();
  mockBoundaryResponses();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
  window.matchMedia = originalMatchMedia;
});

describe("MainLayout accessibility", () => {
  it("does not move focus on first load and applies scroll-padding from theme spacing on main", async () => {
    renderAppShell();

    await screen.findByRole("heading", { level: 1, name: "Dashboard" });
    expect(document.activeElement).toBe(document.body);

    const mainEl = document.getElementById("main-content");
    expect(mainEl).not.toBeNull();
    const styles = getComputedStyle(mainEl as HTMLElement);
    expect(styles.scrollPaddingTop).toBe("72px");
    expect(styles.scrollPaddingBottom).toBe("72px");
  });

  it("moves focus to the new page h1 on sidebar link click, clears tabIndex on blur, and falls back to main when no h1 exists", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderAppShell();

    await flushMicrotasks();
    expect(screen.getByRole("heading", { level: 1, name: "Dashboard" })).not.toBeNull();

    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    await user.click(within(nav).getByRole("link", { name: "Reports" }));

    const reportsHeading = screen.getByRole("heading", { level: 1, name: "Reports" });
    expect(document.activeElement).toBe(reportsHeading);
    expect(reportsHeading.getAttribute("tabindex")).toBe("-1");

    await user.tab();
    expect(reportsHeading.hasAttribute("tabindex")).toBe(false);

    await user.click(within(nav).getByRole("link", { name: "My Work" }));
    expect(screen.getByText("My Work Queue")).not.toBeNull();

    const mainEl = document.getElementById("main-content");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(document.activeElement).toBe(mainEl);
  });

  it("does not move focus on a search-only change", async () => {
    const user = userEvent.setup();
    renderAppShell({ initialEntry: "/reports" });

    const applyFilterBtn = await screen.findByRole("button", { name: "Apply filter" });
    await user.click(applyFilterBtn);

    await screen.findByText("Filter: overdue");
    expect(document.activeElement).toBe(applyFilterBtn);
  });

  it("keeps focus inside an open dialog when pathname changes", async () => {
    const user = userEvent.setup();
    seedSession();
    render(
      <BenchModeProvider>
        <ThemeModeProvider>
          <AuthProvider>
            <MemoryRouter initialEntries={["/dashboard"]}>
              <PersistentDialogHarness />
            </MemoryRouter>
          </AuthProvider>
        </ThemeModeProvider>
      </BenchModeProvider>
    );

    const dialogButton = await screen.findByRole("button", { name: "Navigate while open" });
    expect(document.activeElement).toBe(dialogButton);

    await user.click(dialogButton);

    await waitFor(() => {
      expect(document.querySelector("h1")?.textContent).toBe("Reports");
    });
    expect(document.activeElement).toBe(dialogButton);
  });

  it("keeps focus inside an open modal drawer when pathname changes", async () => {
    const user = userEvent.setup();
    seedSession();
    render(
      <BenchModeProvider>
        <ThemeModeProvider>
          <AuthProvider>
            <MemoryRouter initialEntries={["/dashboard"]}>
              <PersistentModalDrawerHarness />
            </MemoryRouter>
          </AuthProvider>
        </ThemeModeProvider>
      </BenchModeProvider>
    );

    const drawerButton = await screen.findByRole("button", { name: "Navigate inside modal drawer" });
    expect(document.activeElement).toBe(drawerButton);

    await user.click(drawerButton);

    await waitFor(() => {
      expect(document.querySelector("h1")?.textContent).toBe("Reports");
    });
    expect(document.activeElement).toBe(drawerButton);
  });

  it("moves focus to the new page h1 when navigating from a closing GlobalSearchDialog", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderAppShell();

    await flushMicrotasks();
    await user.click(screen.getByRole("button", { name: "Search MicroLIMS (Ctrl+K)" }));

    const searchInput = screen.getByRole("combobox", {
      name: "Search MicroLIMS across samples, orders, materials, equipment, and documents"
    });
    await user.type(searchInput, "rep");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });
    const resultItem = screen.getByText("Monthly QC Report");
    await user.click(resultItem);

    // Let GlobalSearchDialog's Fade exit transition complete (~195ms) so aria-hidden clears on #root.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });

    const reportsHeading = screen.getByRole("heading", { level: 1, name: "Reports" });
    expect(document.activeElement).toBe(reportsHeading);
  });

  it("waits while main has an aria-hidden ancestor and focuses h1 once aria-hidden is removed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderAppShell();

    await flushMicrotasks();
    const mainEl = document.getElementById("main-content") as HTMLElement;
    const ancestor = mainEl.parentElement as HTMLElement;
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    const reportsLink = within(nav).getByRole("link", { name: "Reports" });
    ancestor.setAttribute("aria-hidden", "true");

    await user.click(reportsLink);

    const reportsHeading = screen.getByRole("heading", { level: 1, name: "Reports", hidden: true });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(document.activeElement).not.toBe(reportsHeading);
    expect(document.activeElement).not.toBe(mainEl);

    ancestor.removeAttribute("aria-hidden");
    await flushMicrotasks();
    expect(document.activeElement).toBe(reportsHeading);
  });

  it("keeps observing beyond 300 ms while a loader is present and focuses lazy h1 up to 3000 ms", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    let resolveLazy!: (mod: { default: ComponentType }) => void;
    const LazyReports = lazy(
      () =>
        new Promise<{ default: ComponentType }>((resolve) => {
          resolveLazy = resolve;
        })
    );

    renderAppShell({
      reportsElement: (
        <Suspense fallback={<LoadingSpinner label="Loading lazy page" />}>
          <LazyReports />
        </Suspense>
      )
    });

    await flushMicrotasks();
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    await user.click(within(nav).getByRole("link", { name: "Reports" }));
    expect(screen.getByRole("progressbar", { name: "Loading lazy page" })).not.toBeNull();

    const mainEl = document.getElementById("main-content");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(450);
    });
    expect(document.activeElement).not.toBe(mainEl);

    resolveLazy({
      default: function ResolvedLazyPage() {
        return <PageHeader title="Lazy Reports" />;
      }
    });
    await flushMicrotasks();

    const lazyHeading = screen.getByRole("heading", { level: 1, name: "Lazy Reports" });
    expect(document.activeElement).toBe(lazyHeading);
  });

  it("does not steal focus from a control the user focused while a lazy route is loading", async () => {
    const user = userEvent.setup();
    let resolveLazy!: (mod: { default: ComponentType }) => void;
    const LazyReports = lazy(
      () =>
        new Promise<{ default: ComponentType }>((resolve) => {
          resolveLazy = resolve;
        })
    );

    renderAppShell({
      reportsElement: (
        <Suspense fallback={<LoadingSpinner label="Loading lazy page" />}>
          <LazyReports />
        </Suspense>
      )
    });

    await screen.findByRole("heading", { level: 1, name: "Dashboard" });
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    await user.click(within(nav).getByRole("link", { name: "Reports" }));
    await screen.findByRole("progressbar", { name: "Loading lazy page" });

    const collapseBtn = screen.getByRole("button", { name: "Collapse sidebar" });
    await user.click(collapseBtn);
    const expandBtn = screen.getByRole("button", { name: "Expand sidebar" });
    expect(document.activeElement).toBe(expandBtn);

    resolveLazy({
      default: function ResolvedLazyPage() {
        return <PageHeader title="Lazy Reports" />;
      }
    });

    await screen.findByRole("heading", { level: 1, name: "Lazy Reports" });
    expect(document.activeElement).toBe(expandBtn);
  });

  it("does not reset main scroll position on route change", async () => {
    const user = userEvent.setup();
    renderAppShell();

    await screen.findByRole("heading", { level: 1, name: "Dashboard" });
    const mainEl = document.getElementById("main-content") as HTMLElement;
    mainEl.scrollTop = 240;
    const scrollToMock = vi.fn();
    mainEl.scrollTo = scrollToMock;

    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    await user.click(within(nav).getByRole("link", { name: "Reports" }));

    await screen.findByRole("heading", { level: 1, name: "Reports" });
    expect(mainEl.scrollTop).toBe(240);
    expect(scrollToMock).not.toHaveBeenCalled();
  });

  it("rejects a stale h1 from the previous route and falls back to main", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const staleHeading = document.createElement("h1");
    staleHeading.textContent = "Stale Dashboard";

    renderAppShell({
      dashboardElement: <ReusedHeadingView headingNode={staleHeading} />,
      myWorkElement: <ReusedHeadingView headingNode={staleHeading} body="No new heading" />
    });

    await flushMicrotasks();
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    await user.click(within(nav).getByRole("link", { name: "My Work" }));
    expect(screen.getByText("No new heading")).not.toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(document.activeElement).not.toBe(staleHeading);
    expect(document.activeElement).toBe(document.getElementById("main-content"));
  });

  it("exposes one Main navigation landmark in the mobile drawer, closes on Escape, and returns focus to the toggle", async () => {
    const user = userEvent.setup();
    setMediaMatcher((query) => query.includes("max-width"));

    renderAppShell();
    await screen.findByRole("heading", { level: 1, name: "Dashboard" });

    const toggleBtn = screen.getByRole("button", { name: "Toggle navigation menu" });
    await user.click(toggleBtn);

    const navLandmarks = await screen.findAllByRole("navigation", { name: "Main navigation" });
    expect(navLandmarks).toHaveLength(1);

    await user.keyboard("{Escape}");

    await waitFor(() => {
      expect(screen.queryByRole("navigation", { name: "Main navigation" })).toBeNull();
    });
    expect(document.activeElement).toBe(toggleBtn);
  });

  it("navigating from the mobile drawer moves focus to the new page h1 rather than the toggle", async () => {
    const user = userEvent.setup();
    setMediaMatcher((query) => query.includes("max-width"));

    renderAppShell();
    await screen.findByRole("heading", { level: 1, name: "Dashboard" });

    await user.click(screen.getByRole("button", { name: "Toggle navigation menu" }));
    const nav = await screen.findByRole("navigation", { name: "Main navigation" });

    await user.click(within(nav).getByRole("link", { name: "Reports" }));

    const reportsHeading = await screen.findByRole("heading", { level: 1, name: "Reports" });
    expect(document.activeElement).toBe(reportsHeading);
  });

  it("reaches the skip link first on Tab from page load, has >= 24px minHeight, and focuses main on activation", async () => {
    const user = userEvent.setup();
    renderAppShell();

    await screen.findByRole("heading", { level: 1, name: "Dashboard" });

    await user.tab();
    const skipLink = screen.getByRole("link", { name: "Skip to main content" });
    expect(document.activeElement).toBe(skipLink);
    expect(getComputedStyle(skipLink).minHeight).toBe("24px");

    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(document.getElementById("main-content"));
  });
});
