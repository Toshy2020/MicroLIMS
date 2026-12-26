import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { ThemeProvider } from "@mui/material";
import { lightTheme } from "../../theme";
import { AuthProvider } from "../../contexts/AuthContext";
import {
  signatureRequestService,
  type SignatureRequestDto
} from "../../services/signatureRequestService";
import { SignatureRequestPage } from "./SignatureRequestPage";

vi.mock("../../services/signatureRequestService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/signatureRequestService")>();
  return {
    ...actual,
    signatureRequestService: {
      list: vi.fn(),
      forRecord: vi.fn(),
      getById: vi.fn(),
      sign: vi.fn(),
      refuse: vi.fn(),
      withdraw: vi.fn()
    }
  };
});

const dto: SignatureRequestDto = {
  id: 55,
  version: 2,
  kind: "SampleAddLaboratory",
  status: "Waiting",
  entityType: "Sample",
  entityId: 11,
  sampleId: 11,
  sectionId: 3,
  expectedVersion: 9,
  subjectSummary: "RM-0011",
  reason: "Add micro testing",
  requiredPermission: "Erp.ApproveCorrection",
  requiredSigner: "Qa",
  requestedByUserId: 1,
  requestedByName: "Alice",
  requestedAtUtc: "2026-12-26T09:00:00Z",
  firstSignatureId: 7,
  decidedByUserId: null,
  decidedByName: null,
  decidedAtUtc: null,
  decisionReason: null,
  secondSignatureId: null,
  deliveryWarning: null,
  secondSignatureMeaning: "ErpCorrectionApproved",
  secondSignatureMeaningText: "I approve this change.",
  firstSignature: null,
  secondSignature: null,
  canSign: true,
  canRefuse: true,
  canWithdraw: false,
  changes: [{ field: "laboratory", label: "Laboratory", oldValue: null, newValue: "Microbiology", items: null }]
};

function renderPage(initialEntry = "/signature-requests/55") {
  return render(
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <AuthProvider>
          <Routes>
            <Route path="/signature-requests/:id" element={<SignatureRequestPage />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    </ThemeProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("SignatureRequestPage", () => {
  it("loads the request by id from the route", async () => {
    vi.mocked(signatureRequestService.getById).mockResolvedValueOnce(dto);
    renderPage();

    expect(await screen.findByText("RM-0011")).toBeTruthy();
    expect(screen.getByText("Microbiology")).toBeTruthy();
    expect(screen.getByRole("link", { name: "All signature requests" }).getAttribute("href")).toBe("/signature-requests");
    expect(signatureRequestService.getById).toHaveBeenCalledWith(55, expect.any(AbortSignal));
  });

  it("clears the old request immediately when the route id changes", async () => {
    let resolveSecond!: (value: SignatureRequestDto) => void;
    const secondPromise = new Promise<SignatureRequestDto>((resolve) => { resolveSecond = resolve; });
    vi.mocked(signatureRequestService.getById)
      .mockResolvedValueOnce(dto)
      .mockReturnValueOnce(secondPromise);

    const user = userEvent.setup();
    render(
      <ThemeProvider theme={lightTheme}>
        <MemoryRouter initialEntries={["/signature-requests/55"]}>
          <AuthProvider>
            <Routes>
              <Route
                path="/signature-requests/:id"
                element={
                  <>
                    <SignatureRequestPage />
                    <Link to="/signature-requests/99">Go 99</Link>
                  </>
                }
              />
            </Routes>
          </AuthProvider>
        </MemoryRouter>
      </ThemeProvider>
    );
    expect(await screen.findByText("RM-0011")).toBeTruthy();
    await user.click(screen.getByRole("link", { name: "Go 99" }));
    await waitFor(() => expect(signatureRequestService.getById).toHaveBeenCalledWith(99, expect.any(AbortSignal)));
    expect(screen.queryByText("RM-0011")).toBeNull();
    resolveSecond({ ...dto, id: 99, subjectSummary: "RM-0099" });
    expect(await screen.findByText("RM-0099")).toBeTruthy();
  });

  it("shows an error and retries when loading fails", async () => {
    const user = userEvent.setup();
    vi.mocked(signatureRequestService.getById)
      .mockRejectedValueOnce(new Error("Forbidden"))
      .mockResolvedValueOnce(dto);
    renderPage();

    expect(await screen.findByRole("alert")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByText("RM-0011")).toBeTruthy());
  });
});
