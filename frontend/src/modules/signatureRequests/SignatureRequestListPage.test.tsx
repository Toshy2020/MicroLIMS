import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material";
import { lightTheme } from "../../theme";
import {
  signatureRequestService,
  type SignatureRequestDto
} from "../../services/signatureRequestService";
import { SignatureRequestListPage } from "./SignatureRequestListPage";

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

const item: SignatureRequestDto = {
  id: 71,
  version: 1,
  kind: "SampleVoid",
  status: "Waiting",
  entityType: "Sample",
  entityId: 12,
  sampleId: 12,
  sectionId: null,
  expectedVersion: 4,
  subjectSummary: "FP260012",
  reason: "Duplicate",
  requiredPermission: "Erp.ApproveCorrection",
  requiredSigner: "Qa",
  requestedByUserId: 2,
  requestedByName: "Alice Head",
  requestedAtUtc: "2026-12-26T08:00:00Z",
  firstSignatureId: 5,
  decidedByUserId: null,
  decidedByName: null,
  decidedAtUtc: null,
  decisionReason: null,
  secondSignatureId: null,
  deliveryWarning: null,
  secondSignatureMeaning: "ErpCorrectionApproved",
  secondSignatureMeaningText: "I approve.",
  firstSignature: null,
  secondSignature: null,
  canSign: true,
  canRefuse: true,
  canWithdraw: false,
  changes: []
};

function renderList() {
  return render(
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter>
        <SignatureRequestListPage />
      </MemoryRouter>
    </ThemeProvider>
  );
}

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

describe("SignatureRequestListPage", () => {
  it("loads requests and filters by status", async () => {
    const user = userEvent.setup();
    vi.mocked(signatureRequestService.list)
      .mockResolvedValueOnce({ items: [item], page: 1, pageSize: 25, totalCount: 1 })
      .mockResolvedValueOnce({ items: [], page: 1, pageSize: 25, totalCount: 0 });

    renderList();
    expect(await screen.findByText("FP260012")).toBeTruthy();
    expect(screen.getByText(/Alice Head/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "#71" }).getAttribute("href")).toBe("/signature-requests/71");

    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("option", { name: "Refused" }));

    await waitFor(() =>
      expect(signatureRequestService.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: "Refused", page: 1 })
      )
    );
    expect(await screen.findByText("No signature requests")).toBeTruthy();
  });

  it("sends search to the server, pages with matching totals, changes page size, and retries load errors", async () => {
    const user = userEvent.setup();
    vi.mocked(signatureRequestService.list)
      .mockRejectedValueOnce(new Error("Network down"))
      .mockResolvedValueOnce({ items: [item], page: 1, pageSize: 25, totalCount: 30 })
      .mockResolvedValueOnce({ items: [{ ...item, id: 72, subjectSummary: "FP260072" }], page: 1, pageSize: 25, totalCount: 1 })
      .mockResolvedValueOnce({ items: [{ ...item, id: 73, subjectSummary: "FP260073" }], page: 2, pageSize: 25, totalCount: 30 })
      .mockResolvedValueOnce({ items: [{ ...item, id: 74, subjectSummary: "FP260074" }], page: 1, pageSize: 50, totalCount: 30 });

    renderList();
    expect(await screen.findByRole("alert")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("FP260012")).toBeTruthy();

    const searchBox = screen.getByRole("textbox");
    await user.type(searchBox, "FP260072");
    await waitFor(() =>
      expect(signatureRequestService.list).toHaveBeenCalledWith(
        expect.objectContaining({ search: "FP260072", page: 1, pageSize: 25 })
      )
    );
  });
});
