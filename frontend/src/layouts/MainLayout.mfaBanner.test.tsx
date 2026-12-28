import { AxiosError, AxiosHeaders, type AxiosResponse, type InternalAxiosRequestConfig } from "axios";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it } from "vitest";
import { AuthProvider } from "../contexts/AuthContext";
import { ProfileSecuritySection } from "../modules/authentication/components/ProfileSecuritySection";
import { apiClient } from "../services/apiClient";
import { signInForTest } from "../services/drafts/draftTestUtils";
import { BenchModeProvider } from "../theme/BenchModeContext";
import { ThemeModeProvider } from "../theme/ThemeModeContext";
import { MainLayout } from "./MainLayout";

// W5-3.2f: the second-factor banner follows what the profile just did, from the server's own answer.
const originalAdapter = apiClient.defaults.adapter;
afterEach(() => {
  cleanup();
  apiClient.defaults.adapter = originalAdapter;
  localStorage.clear();
  sessionStorage.clear();
});

const status = (over: object) => ({
  enrolled: false,
  type: null,
  recoveryCodesRemaining: 0,
  required: true,
  enrolmentDueAt: "2030-01-15T10:00:00Z",
  trustedDevices: [],
  ...over
});
const due = status({});
const enrolled = status({ enrolled: true, type: "AuthenticatorApp", recoveryCodesRemaining: 8, enrolmentDueAt: null });

type Reply = { resolve: (data: unknown) => void; reject: () => void };

// Status requests are held until the test answers them; everything else is answered at once.
function serve() {
  const statusRequests: Reply[] = [];
  apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const answer = (data: unknown): AxiosResponse => ({ config, data: { success: true, data }, status: 200, statusText: "OK", headers: new AxiosHeaders() });
    const url = config.url ?? "";
    if (url === "/auth/mfa/status") {
      return new Promise<AxiosResponse>((resolve, reject) => {
        statusRequests.push({
          resolve: (data) => resolve(answer(data)),
          reject: () => reject(new AxiosError("Network Error", "ERR_NETWORK", config))
        });
      });
    }
    if (url === "/auth/mfa/enrol/start") {
      return answer({ manualKey: "JBSWY3DPEHPK3PXP", otpAuthUri: "otpauth://totp/x", qrSvg: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
    }
    if (url === "/auth/mfa/enrol/confirm") return answer({ recoveryCodes: ["AAAA-1111"] });
    if (url.includes("notifications") && !url.includes("count")) return answer([]);
    if (url.includes("sections")) return answer([]);
    return answer({ unreadCount: 0 });
  };
  return statusRequests;
}

function mount() {
  signInForTest(7);
  return render(
    <BenchModeProvider>
      <ThemeModeProvider>
        <AuthProvider>
          <MemoryRouter initialEntries={["/profile"]}>
            <Routes>
              <Route element={<MainLayout />}>
                <Route path="/profile" element={<ProfileSecuritySection />} />
              </Route>
              <Route path="*" element={<div>Redirected</div>} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </ThemeModeProvider>
    </BenchModeProvider>
  );
}

const banner = () => screen.queryByRole("link", { name: "Set up second factor", hidden: true });
const answer = async (requests: Reply[], index: number, data: unknown) => {
  await act(async () => requests[index].resolve(data));
};

async function setUp(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Set up" }));
  await user.type(screen.getByLabelText(/^Password/), "Pass#123");
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await user.type(await screen.findByLabelText("6-digit code"), "123456");
  await user.click(screen.getByRole("button", { name: "Confirm" }));
  await screen.findByText("AAAA-1111");
}

it("removes the banner after setup without a reload, leaving the open codes in place while it asks", async () => {
  const user = userEvent.setup();
  const requests = serve();
  mount();
  await waitFor(() => expect(requests).toHaveLength(2));
  await answer(requests, 0, due);
  await answer(requests, 1, due);
  expect(banner()).toBeTruthy();

  await setUp(user);
  await waitFor(() => expect(requests).toHaveLength(3));
  // The new status is not here yet: nothing is guessed, nothing moves.
  expect(banner()).toBeTruthy();
  expect(screen.getByText("AAAA-1111")).toBeTruthy();
  expect(screen.queryByText("Redirected")).toBeNull();

  await answer(requests, 2, enrolled);
  await waitFor(() => expect(banner()).toBeNull());
  expect(screen.getByText("AAAA-1111")).toBeTruthy();
  expect(screen.queryByText("Redirected")).toBeNull();
});

it("keeps the old status when asking again fails", async () => {
  const user = userEvent.setup();
  const requests = serve();
  mount();
  await waitFor(() => expect(requests).toHaveLength(2));
  await answer(requests, 0, due);
  await answer(requests, 1, due);
  await setUp(user);
  await waitFor(() => expect(requests).toHaveLength(3));
  await act(async () => requests[2].reject());
  expect(banner()).toBeTruthy();
  expect(screen.getByText("AAAA-1111")).toBeTruthy();
});

it("does not let an earlier, late answer bring the banner back", async () => {
  const user = userEvent.setup();
  const requests = serve();
  mount();
  await waitFor(() => expect(requests).toHaveLength(2));
  // Children ask first, then the layout: 0 is the profile card, 1 the layout.
  await answer(requests, 0, due);
  await setUp(user);
  await waitFor(() => expect(requests).toHaveLength(3));
  await answer(requests, 2, enrolled);
  await answer(requests, 1, due);
  expect(banner()).toBeNull();
});

it("shows the banner after removal when the server now asks for a second factor", async () => {
  const user = userEvent.setup();
  const requests = serve();
  mount();
  await waitFor(() => expect(requests).toHaveLength(2));
  await answer(requests, 0, status({ enrolled: true, type: "AuthenticatorApp", required: false, enrolmentDueAt: null }));
  await answer(requests, 1, status({ enrolled: true, required: false, enrolmentDueAt: null }));
  await user.click(await screen.findByRole("button", { name: "Remove" }));
  await user.type(screen.getByLabelText(/^Password/), "Pass#123");
  await user.type(screen.getByLabelText("6-digit code"), "123456");
  await user.click(screen.getByRole("button", { name: "Remove second factor" }));
  // The card and the layout each ask the server again.
  await waitFor(() => expect(requests).toHaveLength(4));
  await answer(requests, 2, due);
  await answer(requests, 3, due);
  await waitFor(() => expect(banner()).toBeTruthy());
});
