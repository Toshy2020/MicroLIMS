import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { AuthProvider } from "../contexts/AuthContext";
import { resetSharedMyLabsRequests, useMyLabs } from "./useMyLabs";
import { clearCachedLabs, startNewLabsSession } from "./myLabsCache";

const getMySections = vi.fn();
vi.mock("../services/laboratorySectionService", () => ({
  laboratorySectionService: { getMySections: (...a: unknown[]) => getMySections(...a) }
}));

function seedAuth(role = "Analyst", permissions: string[] = [], username = "scope.tester") {
  const b64 = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, "");
  localStorage.setItem("microlims_token", `${b64({ alg: "none" })}.${b64({ role, permission: permissions })}.x`);
  localStorage.setItem("microlims_username", username);
  localStorage.setItem("microlims_user_id", "71");
  localStorage.setItem("microlims_role", role);
  localStorage.setItem("microlims_permissions", JSON.stringify(permissions));
}

const MICRO = {
  sectionId: 1,
  sectionCode: "MICRO",
  sectionName: "Microbiology Lab",
  departmentId: 1,
  departmentCode: "QC",
  departmentName: "QC"
};
const FP = {
  sectionId: 2,
  sectionCode: "FP",
  sectionName: "Physicochemical Lab",
  departmentId: 1,
  departmentCode: "QC",
  departmentName: "QC"
};
const STAB = {
  sectionId: 3,
  sectionCode: "STAB",
  sectionName: "Stability Lab",
  departmentId: 2,
  departmentCode: "RD",
  departmentName: "RD"
};

const wrapper = ({ children }: { children: ReactNode }) => <AuthProvider>{children}</AuthProvider>;

describe("useMyLabs scope error and retry", () => {
  beforeEach(() => {
    getMySections.mockReset();
    resetSharedMyLabsRequests();
    startNewLabsSession();
    clearCachedLabs();
    window.localStorage.clear();
    seedAuth();
  });

  afterEach(() => {
    clearCachedLabs();
    window.localStorage.clear();
  });

  it("distinguishes a failed section lookup from having no sections", async () => {
    getMySections.mockRejectedValueOnce(new Error("network down"));
    const failed = renderHook(() => useMyLabs(), { wrapper });
    await waitFor(() => expect(failed.result.current.loading).toBe(false));
    expect(failed.result.current.error).toBe(true);
    expect(failed.result.current.codes).toEqual([]);
    failed.unmount();

    resetSharedMyLabsRequests();
    getMySections.mockResolvedValueOnce([]);
    const empty = renderHook(() => useMyLabs(), { wrapper });
    await waitFor(() => expect(empty.result.current.loading).toBe(false));
    expect(empty.result.current.error).toBe(false);
    expect(empty.result.current.codes).toEqual([]);
  });

  it("reports error even for Sections.ViewAll when /org/my-sections fails", async () => {
    seedAuth("CustomRole", ["Sections.ViewAll"]);
    getMySections.mockRejectedValueOnce(new Error("500"));
    const { result } = renderHook(() => useMyLabs(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe(true);
  });

  it("retries /org/my-sections when reload is called after a failure", async () => {
    getMySections.mockRejectedValueOnce(new Error("503"));
    const { result } = renderHook(() => useMyLabs(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe(true);

    getMySections.mockResolvedValueOnce([MICRO]);
    act(() => result.current.reload());

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.codes).toEqual(["MICRO"]);
      expect(result.current.error).toBe(false);
    });
    expect(getMySections).toHaveBeenCalledTimes(2);
  });

  it("includes every active section returned by the server for Sections.ViewAll (item 6)", async () => {
    seedAuth("CustomRole", ["Sections.ViewAll"]);
    getMySections.mockResolvedValueOnce([MICRO, FP, STAB]);
    const { result } = renderHook(() => useMyLabs(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.codes).toEqual(["MICRO", "FP", "STAB"]);
  });

  it("updates other mounted hooks (e.g. menu) on a successful Retry without extra requests (item 8)", async () => {
    getMySections.mockRejectedValueOnce(new Error("500"));
    const menu = renderHook(() => useMyLabs(), { wrapper });
    const page = renderHook(() => useMyLabs(), { wrapper });
    await waitFor(() => {
      expect(menu.result.current.error).toBe(true);
      expect(page.result.current.error).toBe(true);
    });
    expect(getMySections).toHaveBeenCalledTimes(1);

    getMySections.mockResolvedValueOnce([MICRO]);
    act(() => page.result.current.reload());

    await waitFor(() => {
      expect(page.result.current.error).toBe(false);
      expect(page.result.current.codes).toEqual(["MICRO"]);
      expect(menu.result.current.error).toBe(false);
      expect(menu.result.current.codes).toEqual(["MICRO"]);
    });
    expect(getMySections).toHaveBeenCalledTimes(2);
  });

  it("broadcasts successes only: a failed first load or retry never clears another mounted caller (r2 item 2)", async () => {
    getMySections.mockResolvedValueOnce([MICRO]);
    const menu = renderHook(() => useMyLabs(), { wrapper });
    await waitFor(() => expect(menu.result.current.codes).toEqual(["MICRO"]));

    // Mount page B while menu A stays subscribed in listeners, then make page B reload() fail.
    getMySections.mockResolvedValueOnce([MICRO]);
    const page = renderHook(() => useMyLabs(), { wrapper });
    await waitFor(() => expect(page.result.current.codes).toEqual(["MICRO"]));

    getMySections.mockRejectedValueOnce(new Error("500"));
    act(() => page.result.current.reload());

    await waitFor(() => expect(page.result.current.error).toBe(true));
    expect(menu.result.current.error).toBe(false);
    expect(menu.result.current.codes).toEqual(["MICRO"]);
  });

  it("keeps the last good list on a failed silent reload and exposes refreshError on the caller only (r2 item 2)", async () => {
    getMySections.mockResolvedValueOnce([MICRO]);
    const menu = renderHook(() => useMyLabs(), { wrapper });
    const page = renderHook(() => useMyLabs(), { wrapper });
    await waitFor(() => {
      expect(menu.result.current.codes).toEqual(["MICRO"]);
      expect(page.result.current.codes).toEqual(["MICRO"]);
    });

    getMySections.mockRejectedValueOnce(new Error("503"));
    act(() => page.result.current.reload({ silent: true }));

    await waitFor(() => expect(page.result.current.refreshError).toBe(true));
    expect(page.result.current.error).toBe(false);
    expect(page.result.current.codes).toEqual(["MICRO"]);
    expect(menu.result.current.error).toBe(false);
    expect(menu.result.current.refreshError).toBe(false);
    expect(menu.result.current.codes).toEqual(["MICRO"]);
  });

  it("never lets an older slower answer overwrite a newer one for its own caller either (r2 item 2)", async () => {
    let resolveFirst!: (value: typeof MICRO[]) => void;
    getMySections.mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }));
    const first = renderHook(() => useMyLabs(), { wrapper });
    const second = renderHook(() => useMyLabs(), { wrapper });

    getMySections.mockResolvedValueOnce([FP]);
    act(() => second.result.current.reload());

    await waitFor(() => {
      expect(second.result.current.codes).toEqual(["FP"]);
      expect(first.result.current.codes).toEqual(["FP"]);
    });

    act(() => resolveFirst([MICRO]));
    await new Promise((r) => setTimeout(r, 30));

    expect(first.result.current.codes).toEqual(["FP"]);
    expect(second.result.current.codes).toEqual(["FP"]);
  });

  // The menu's request hangs past the share window, so the page's mount starts a second, newer request.
  function mountMenuThenNewerPage() {
    const now = vi.spyOn(Date, "now");
    const start = 1_800_000_000_000;
    now.mockReturnValue(start);
    let resolveMenu!: (value: typeof MICRO[]) => void;
    let resolvePage!: (value: typeof MICRO[]) => void;
    let rejectPage!: (reason: Error) => void;
    getMySections
      .mockImplementationOnce(() => new Promise((r) => { resolveMenu = r; }))
      .mockImplementationOnce(() => new Promise((r, j) => { resolvePage = r; rejectPage = j; }));
    const menu = renderHook(() => useMyLabs(), { wrapper });
    now.mockReturnValue(start + 16_000);
    const page = renderHook(() => useMyLabs(), { wrapper });
    now.mockRestore();
    expect(getMySections).toHaveBeenCalledTimes(2);
    return { menu, page, resolveMenu, resolvePage, rejectPage };
  }

  it("uses an older answer when the newer request failed, instead of loading forever", async () => {
    const { menu, page, resolveMenu, rejectPage } = mountMenuThenNewerPage();
    await act(async () => rejectPage(new Error("500")));
    await waitFor(() => expect(page.result.current.error).toBe(true));
    expect(menu.result.current.loading).toBe(true);

    await act(async () => resolveMenu([MICRO]));
    await waitFor(() => expect(menu.result.current.loading).toBe(false));
    expect(menu.result.current.codes).toEqual(["MICRO"]);
  });

  it("gives a newer answer to the menu even when the page that asked for it has closed", async () => {
    const { menu, page, resolveMenu, resolvePage } = mountMenuThenNewerPage();
    page.unmount();
    await act(async () => resolvePage([FP]));
    await waitFor(() => expect(menu.result.current.loading).toBe(false));
    expect(menu.result.current.codes).toEqual(["FP"]);

    await act(async () => resolveMenu([MICRO]));
    expect(menu.result.current.codes).toEqual(["FP"]);
    expect(menu.result.current.loading).toBe(false);
  });
});
