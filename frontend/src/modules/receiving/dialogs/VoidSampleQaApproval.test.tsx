import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { AuthProvider } from "../../../contexts/AuthContext";
import { ReceiveService } from "../services/ReceiveService";
import { VoidSampleConfirmationDialog } from "./VoidSampleConfirmationDialog";
import type { SampleRecord } from "../types/receivingTypes";

vi.mock("../services/ReceiveService", () => ({ ReceiveService: { voidSample: vi.fn() } }));
vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn().mockResolvedValue({ ErpCorrectionApproved: "Recorded ErpCorrectionApproved" })
}));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it("resubmits the original void request with QA approval after the coded refusal", async () => {
  const user = userEvent.setup();
  const sample = {
    sampleId: 7, referenceNumber: "RM-7", displayName: "Receipt", category: "RawMaterial", batchNumber: "B1",
  } as SampleRecord;
  vi.mocked(ReceiveService.voidSample)
    .mockRejectedValueOnce({ response: { data: { errorDetails: [{ code: "Erp.CorrectionApprovalRequired" }] } } })
    .mockResolvedValueOnce(sample);
  const onSuccess = vi.fn();
  render(<PinnedLightTheme><MemoryRouter><AuthProvider>
    <VoidSampleConfirmationDialog open sample={sample} onClose={() => undefined} onSuccess={onSuccess} />
  </AuthProvider></MemoryRouter></PinnedLightTheme>);
  const reason = await screen.findByRole("textbox", { name: /Reason for Voiding/ });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })));
  await user.type(reason, "Duplicate");
  await user.click(screen.getByRole("button", { name: "Sign & Void" }));
  const signature = within(await screen.findByRole("dialog", { name: "Electronic Signature" }));
  await user.type(signature.getByLabelText(/Password/), "actor-password");
  await user.click(signature.getByRole("button", { name: "Sign" }));
  expect(ReceiveService.voidSample).toHaveBeenNthCalledWith(1, 7, "Duplicate", "actor-password");

  const approval = within(await screen.findByRole("dialog", { name: "QA correction approval" }));
  expect(await approval.findByText("Recorded ErpCorrectionApproved")).toBeTruthy();
  expect(approval.getByText("RM-7")).toBeTruthy();
  expect(approval.getByText("Void this sample record")).toBeTruthy();
  expect(approval.getByText("Duplicate")).toBeTruthy();
  await user.type(approval.getByLabelText(/QA username/), "quality");
  await user.type(approval.getByLabelText(/QA password/), "qa-password");
  await user.type(approval.getByLabelText(/Reason/), "Confirmed duplicate");
  await user.click(approval.getByRole("button", { name: "Sign" }));
  await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
  expect(ReceiveService.voidSample).toHaveBeenNthCalledWith(2, 7, "Duplicate", "actor-password", {
    qaUsername: "quality", qaPassword: "qa-password", reason: "Confirmed duplicate",
  });
});
