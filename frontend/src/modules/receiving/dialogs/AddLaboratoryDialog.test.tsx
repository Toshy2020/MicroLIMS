import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { AxiosError, AxiosHeaders } from "axios";
import { type SignatureRequestDto } from "../../../services/signatureRequestService";
import { ReceiveService } from "../services/ReceiveService";
import { AddLaboratoryDialog } from "./AddLaboratoryDialog";
import type { SampleRecord } from "../types/receivingTypes";

vi.mock("../../../services/signatureRequestService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../services/signatureRequestService")>();
  return {
    ...actual,
    signatureRequestService: {
      ...actual.signatureRequestService,
      getSampleChangeApproval: vi.fn().mockResolvedValue({
        qaRequired: true,
        meaning: "LaboratoryAddedRequested",
        meaningText: "I request adding a laboratory to this sample. It takes effect only after QA signs."
      })
    }
  };
});

vi.mock("../services/ReceiveService", () => ({
  ReceiveService: {
    receiptLabs: vi.fn().mockResolvedValue([{ sectionId: 9, sectionName: "Chemistry", testCount: 1 }]),
    addLaboratory: vi.fn(),
    getSample: vi.fn()
  }
}));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("shows the recorded meaning and transitions to Sent for signature on 202 Waiting", async () => {
  const user = userEvent.setup();
  const sample = { sampleId: 1, version: 5, itemId: 3, referenceNumber: "S-1", assignedTests: [], category: "RawMaterial" } as unknown as SampleRecord;
  vi.mocked(ReceiveService.addLaboratory).mockResolvedValueOnce({
    kind: "waiting",
    requestId: 64,
    deliveryWarning: null,
    request: { id: 64, version: 1, kind: "SampleAddLaboratory", status: "Waiting", requiredSigner: "Qa" } as SignatureRequestDto
  });
  const onSuccess = vi.fn();
  const onWaiting = vi.fn();
  render(
    <MemoryRouter><AuthProvider><PinnedLightTheme>
      <AddLaboratoryDialog open sample={sample} onClose={vi.fn()} onSuccess={onSuccess} onWaiting={onWaiting} />
    </PinnedLightTheme></AuthProvider></MemoryRouter>
  );
  expect(await screen.findByText(/QA approval is required\. Nothing changes until QA signs on their own screen\./)).toBeTruthy();
  await user.click(await screen.findByRole("combobox"));
  await user.click(screen.getByRole("option", { name: /Chemistry/ }));
  await user.type(screen.getByRole("textbox"), "Additional testing");
  await user.click(screen.getByRole("button", { name: "Sign & send to QA" }));
  expect((await screen.findByText("I request adding a laboratory to this sample. It takes effect only after QA signs.")).closest('[role="alert"]')).toBeTruthy();
  expect(screen.queryByLabelText(/QA username/i)).toBeNull();
  await user.type(screen.getByLabelText(/Password/), "first-password");
  await user.click(screen.getByRole("button", { name: "Sign" }));

  await waitFor(() => expect(ReceiveService.addLaboratory).toHaveBeenCalledWith(1, 9, "Additional testing", "first-password", 5, "LaboratoryAddedRequested"));
  expect(await screen.findByText(/Sent for signature\. Nothing has changed yet\./)).toBeTruthy();
  expect(screen.getByRole("link", { name: "View request" }).getAttribute("href")).toBe("/signature-requests/64");
  expect(onSuccess).not.toHaveBeenCalled();
  expect(onWaiting).toHaveBeenCalledTimes(1);
});

it("offers Reload on 409, refreshes version, and resubmits with the new version and same reason", async () => {
  const user = userEvent.setup();
  const sample = { sampleId: 1, version: 5, itemId: 3, referenceNumber: "S-1", assignedTests: [], category: "RawMaterial" } as unknown as SampleRecord;
  vi.mocked(ReceiveService.getSample).mockResolvedValueOnce({ ...sample, version: 9 });
  const conflict = new AxiosError("Conflict", undefined, undefined, undefined, {
    status: 409, statusText: "Conflict", headers: new AxiosHeaders(), config: { headers: new AxiosHeaders() }, data: { message: "Sample changed." }
  });
  vi.mocked(ReceiveService.addLaboratory)
    .mockRejectedValueOnce(conflict)
    .mockResolvedValueOnce({
      kind: "waiting", requestId: 65, deliveryWarning: null,
      request: { id: 65, version: 1, kind: "SampleAddLaboratory", status: "Waiting", requiredSigner: "Qa" } as SignatureRequestDto
    });

  render(
    <MemoryRouter><AuthProvider><PinnedLightTheme>
      <AddLaboratoryDialog open sample={sample} onClose={vi.fn()} onSuccess={vi.fn()} onWaiting={vi.fn()} />
    </PinnedLightTheme></AuthProvider></MemoryRouter>
  );
  await user.click(await screen.findByRole("combobox"));
  await user.click(screen.getByRole("option", { name: /Chemistry/ }));
  await user.type(screen.getByRole("textbox"), "Keep lab reason");
  await waitFor(() => expect(screen.getByRole("button", { name: "Sign & send to QA" })).toHaveProperty("disabled", false));
  await user.click(screen.getByRole("button", { name: "Sign & send to QA" }));

  await user.type(await screen.findByLabelText(/Password/), "pw-1");
  await user.click(screen.getByRole("button", { name: "Sign" }));
  await user.click(await screen.findByRole("button", { name: "Reload" }));
  await waitFor(() => expect(ReceiveService.getSample).toHaveBeenCalledWith(1));

  await user.type(screen.getByLabelText(/Password/), "pw-1");
  await user.click(screen.getByRole("button", { name: "Sign" }));
  await waitFor(() => expect(ReceiveService.addLaboratory).toHaveBeenNthCalledWith(2, 1, 9, "Keep lab reason", "pw-1", 9, "LaboratoryAddedRequested"));
});
