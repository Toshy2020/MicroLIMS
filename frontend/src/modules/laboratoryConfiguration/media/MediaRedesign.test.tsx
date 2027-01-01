import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { createMemoryRouter, RouterProvider, Routes, Route, MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../../../contexts/AuthContext";
import { i18n } from "../../../i18n";
import { PERMISSIONS } from "../../../routes/routes";
import { apiClient } from "../../../services/apiClient";
import { resetDraftDb } from "../../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { MediaPage } from "./MediaPage";
import { MediaLotRecordPage } from "./MediaLotRecordPage";
import { computeMediaCounts, isLotExpired, lifecycleOf } from "./mediaLifecycle";

import { originalAdapter, originalMatchMedia, setPhoneViewport, MATERIAL, makeLot, makeSummary, installAdapter, seedAuth } from "./mediaRedesignSupport";

beforeEach(async () => {
  await resetDraftDb();
  setPhoneViewport(false);
  seedAuth([
    PERMISSIONS.MEDIA_PREPARE,
    PERMISSIONS.MEDIA_RELEASE,
    PERMISSIONS.TEST_WORKFLOW_EXECUTE,
    PERMISSIONS.CRYOVIALS_MANAGE,
    PERMISSIONS.AUDIT_VIEW
  ]);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  apiClient.defaults.adapter = originalAdapter;
  window.matchMedia = originalMatchMedia;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("mediaLifecycle (server-only expiry and single counting)", () => {
  it("never derives Expired from a past expiryDate; counts Released+isExpired once under Expired", () => {
    const pastDateNotExpired = makeLot(1, { expiryDate: "2000-01-01T00:00:00Z", isReleasedForUse: true, status: "Active", isExpired: false });
    const releasedAndExpired = makeLot(2, { isReleasedForUse: true, status: "Active", isExpired: true });
    const statusExpired = makeLot(3, { status: "Expired", isReleasedForUse: false, isExpired: false });

    expect(isLotExpired(pastDateNotExpired)).toBe(false);
    expect(lifecycleOf(pastDateNotExpired, new Set())).toBe("Released");
    expect(isLotExpired(releasedAndExpired)).toBe(true);
    expect(lifecycleOf(releasedAndExpired, new Set())).toBe("Expired");
    expect(isLotExpired(statusExpired)).toBe(true);

    const counts = computeMediaCounts([pastDateNotExpired, releasedAndExpired, statusExpired], new Set(), true);
    expect(counts.all).toBe(3);
    expect(counts.Released).toBe(1);
    expect(counts.Expired).toBe(2);
    expect(counts["Awaiting Approval"]).toBe(0);

    const unknownCounts = computeMediaCounts([makeLot(4)], new Set(), false);
    expect(unknownCounts["Awaiting Approval"]).toBeNull();
    expect(unknownCounts["Pending Evaluation"]).toBeNull();
  });
});

describe("MediaPage partial outage, redirect, and D12 availability", () => {
  it("shows PartialOutageBanner and unknown counts (—) when awaiting-approval fails, never '0'", async () => {
    installAdapter((url) => {
      if (url === "/media") return [makeLot(1), makeLot(2, { status: "Active", isReleasedForUse: true })];
      if (url === "/media/awaiting-approval") return { __status: 500, __data: { message: "Queue down" } };
      if (url === "/inventory/materials") return [MATERIAL];
      return [];
    });

    render(
      <I18nextProvider i18n={i18n}>
        <PinnedLightTheme>
          <AuthProvider>
            <MemoryRouter initialEntries={["/laboratory-configuration/media"]}>
              <MediaPage />
            </MemoryRouter>
          </AuthProvider>
        </PinnedLightTheme>
      </I18nextProvider>
    );

    expect(await screen.findByText("TSA-1")).toBeTruthy();
    expect(screen.getByText(/approval queue/i)).toBeTruthy();
    const awaitingTab = screen.getByRole("button", { name: /Waiting for approval/i });
    expect(awaitingTab.textContent).toContain("—");
    expect(awaitingTab.textContent).not.toContain("0");
  });

  it("redirects legacy ?mediaId=3 to /laboratory-configuration/media/3", async () => {
    installAdapter((url) => {
      if (url === "/media") return [makeLot(3)];
      if (url === "/media/3/summary") return makeSummary(makeLot(3));
      if (url === "/media/awaiting-approval") return [{ id: 3 }];
      if (url === "/media-evaluations") return [];
      if (url === "/actions/media/3") return [{ action: "media.release", allowed: true }];
      return [];
    });

    const router = createMemoryRouter(
      [
        { path: "/laboratory-configuration/media", element: <MediaPage /> },
        { path: "/laboratory-configuration/media/:id", element: <MediaLotRecordPage /> }
      ],
      { initialEntries: ["/laboratory-configuration/media?mediaId=3"] }
    );

    render(
      <I18nextProvider i18n={i18n}>
        <PinnedLightTheme>
          <AuthProvider>
            <RouterProvider router={router} />
          </AuthProvider>
        </PinnedLightTheme>
      </I18nextProvider>
    );

    expect(await screen.findByRole("heading", { level: 1, name: /TSA-3/i })).toBeTruthy();
    expect(router.state.location.pathname).toBe("/laboratory-configuration/media/3");
  });
});

describe("MediaLotRecordPage D12 gate, If-Match, 409 conflict, and Audit.View", () => {
  it("disables BOTH Release and Reject with the server reason (D12)", async () => {
    const reason = "You cannot approve a media lot you prepared or evaluated.";
    installAdapter((url) => {
      if (url === "/media") return [makeLot(10, { version: 4 })];
      if (url === "/media/10/summary") return makeSummary(makeLot(10));
      if (url === "/media/awaiting-approval") return [{ id: 10 }];
      if (url === "/media-evaluations") return [];
      if (url === "/actions/media/10") return [{ action: "media.release", allowed: false, reason }];
      return [];
    });

    render(
      <I18nextProvider i18n={i18n}>
        <PinnedLightTheme>
          <AuthProvider>
            <MemoryRouter initialEntries={["/laboratory-configuration/media/10"]}>
              <Routes>
                <Route path="/laboratory-configuration/media/:id" element={<MediaLotRecordPage />} />
              </Routes>
            </MemoryRouter>
          </AuthProvider>
        </PinnedLightTheme>
      </I18nextProvider>
    );

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getAllByText(reason)).toHaveLength(1); // banner + Release button + Reject button
    expect(screen.getByRole("button", { name: "Release lot" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("button", { name: "Reject lot" }).getAttribute("aria-disabled")).toBe("true");
  });

  it("sends If-Match on reject, and on 409 reloads while keeping comment and clearing password", async () => {
    let version = 7;
    let firstPost = true;
    const captured = installAdapter((url, method) => {
      if (method === "get" && url === "/media") return [makeLot(10, { version })];
      if (method === "get" && url === "/media/10/summary") return makeSummary(makeLot(10, { version }));
      if (method === "get" && url === "/media/awaiting-approval") return [{ id: 10 }];
      if (method === "get" && url === "/media-evaluations") return [];
      if (method === "get" && url === "/actions/media/10") return [{ action: "media.release", allowed: true }];
      if (method === "get" && url === "/signature-meanings") return { Approved: "Approve lot", "Rejected:Media": "Reject lot" };
      if (method === "post" && url === "/media/10/release") {
        if (firstPost) {
          firstPost = false;
          version = 8;
          return { __status: 409, __data: { message: "Conflict" } };
        }
        return {};
      }
      return [];
    });

    const user = userEvent.setup();
    render(
      <I18nextProvider i18n={i18n}>
        <PinnedLightTheme>
          <AuthProvider>
            <MemoryRouter initialEntries={["/laboratory-configuration/media/10"]}>
              <Routes>
                <Route path="/laboratory-configuration/media/:id" element={<MediaLotRecordPage />} />
              </Routes>
            </MemoryRouter>
          </AuthProvider>
        </PinnedLightTheme>
      </I18nextProvider>
    );

    await user.click(await screen.findByRole("button", { name: "Reject lot" }));
    const dialog = await screen.findByRole("dialog");
    const comment = within(dialog).getByRole("textbox", { name: /Comment/i }) as HTMLTextAreaElement;
    const password = within(dialog).getByLabelText(/^Password/) as HTMLInputElement;
    await user.type(comment, "pH out of spec");
    await user.type(password, "secret-pw");
    await user.click(within(dialog).getByRole("button", { name: "Sign and reject" }));

    expect(await within(dialog).findByText(/Someone else changed this lot/i)).toBeTruthy();
    expect(comment.value).toBe("pH out of spec");
    expect(password.value).toBe("");

    const firstReleasePost = captured.find((r) => r.method === "post" && r.url === "/media/10/release")!;
    expect(firstReleasePost.headers["If-Match"]).toBe('"7"');

    // Second attempt sends reloaded version 8
    await user.type(password, "secret-pw");
    await user.click(within(dialog).getByRole("button", { name: "Sign and reject" }));
    await waitFor(() => expect(captured.filter((r) => r.method === "post" && r.url === "/media/10/release")).toHaveLength(2));
    expect(captured.filter((r) => r.method === "post" && r.url === "/media/10/release")[1].headers["If-Match"]).toBe('"8"');
  });

  it("hides History audit list without Audit.View permission", async () => {
    seedAuth([PERMISSIONS.MEDIA_PREPARE]);
    const captured = installAdapter((url) => {
      if (url === "/media") return [makeLot(10)];
      if (url === "/media/10/summary") return makeSummary(makeLot(10));
      if (url === "/media/awaiting-approval") return [];
      if (url === "/media-evaluations") return [];
      return [];
    });

    const user = userEvent.setup();
    render(
      <I18nextProvider i18n={i18n}>
        <PinnedLightTheme>
          <AuthProvider>
            <MemoryRouter initialEntries={["/laboratory-configuration/media/10"]}>
              <Routes>
                <Route path="/laboratory-configuration/media/:id" element={<MediaLotRecordPage />} />
              </Routes>
            </MemoryRouter>
          </AuthProvider>
        </PinnedLightTheme>
      </I18nextProvider>
    );

    await user.click(await screen.findByRole("tab", { name: "History" }));
    expect(await screen.findByText(/Audit\.View permission/i)).toBeTruthy();
    expect(captured.some((r) => r.url.includes("/audit"))).toBe(false);
  });
});
