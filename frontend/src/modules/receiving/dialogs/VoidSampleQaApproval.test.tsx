import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { AuthProvider } from "../../../contexts/AuthContext";
import type { SignatureRequestDto } from "../../../services/signatureRequestService";
import { ReceiveService } from "../services/ReceiveService";
import { VoidSampleConfirmationDialog } from "./VoidSampleConfirmationDialog";
import type { SampleRecord } from "../types/receivingTypes";

vi.mock("../services/ReceiveService", () => ({ ReceiveService: { voidSample: vi.fn() } }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

const waitingDto = {
  id: 31,
  version: 1,
  kind: "SampleVoid",
  status: "Waiting",
  requiredSigner: "Qa"
} as SignatureRequestDto;

it("shows Sent for signature (never calls onSuccess) when void returns 202 Waiting", async () => {
  const user = userEvent.setup();
  const sample = {
    sampleId: 7, version: 12, referenceNumber: "RM-7", displayName: "Receipt", category: "RawMaterial", batchNumber: "B1",
  } as SampleRecord;
  vi.mocked(ReceiveService.voidSample).mockResolvedValueOnce({
    kind: "waiting",
    requestId: 31,
    deliveryWarning: "Message 4 was sending.",
    request: waitingDto
  });
  const onSuccess = vi.fn();
  const onWaiting = vi.fn();
  render(<PinnedLightTheme><MemoryRouter><AuthProvider>
    <VoidSampleConfirmationDialog open sample={sample} onClose={() => undefined} onSuccess={onSuccess} onWaiting={onWaiting} />
  </AuthProvider></MemoryRouter></PinnedLightTheme>);

  const reason = await screen.findByRole("textbox", { name: /Reason for Voiding/ });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })));
  await user.type(reason, "Duplicate");
  await user.click(screen.getByRole("button", { name: "Sign & Void" }));
  const signature = within(await screen.findByRole("dialog", { name: "Electronic Signature" }));
  expect(signature.queryByLabelText(/QA username/i)).toBeNull();
  await user.type(signature.getByLabelText(/Password/), "actor-password");
  await user.click(signature.getByRole("button", { name: "Sign" }));

  await waitFor(() => expect(ReceiveService.voidSample).toHaveBeenCalledWith(7, "Duplicate", "actor-password", 12));
  expect(await screen.findByText(/Sent for signature\. Nothing has changed yet\./)).toBeTruthy();
  expect(screen.getByText("Message 4 was sending.")).toBeTruthy();
  expect(screen.getByRole("link", { name: "View request" }).getAttribute("href")).toBe("/signature-requests/31");
  expect(onSuccess).not.toHaveBeenCalled();
  expect(onWaiting).toHaveBeenCalledTimes(1);
});
