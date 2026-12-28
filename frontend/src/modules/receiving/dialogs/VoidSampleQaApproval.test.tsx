import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AxiosError, AxiosHeaders } from "axios";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { AuthProvider } from "../../../contexts/AuthContext";
import { signatureRequestService, type SignatureRequestDto } from "../../../services/signatureRequestService";
import { ReceiveService } from "../services/ReceiveService";
import { VoidSampleConfirmationDialog } from "./VoidSampleConfirmationDialog";
import type { SampleRecord } from "../types/receivingTypes";

vi.mock("../services/ReceiveService", () => ({ ReceiveService: { voidSample: vi.fn(), getSample: vi.fn() } }));
vi.mock("../../../services/signatureRequestService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../services/signatureRequestService")>();
  return {
    ...actual,
    signatureRequestService: {
      ...actual.signatureRequestService,
      getSampleChangeApproval: vi.fn()
    }
  };
});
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
  vi.mocked(signatureRequestService.getSampleChangeApproval).mockResolvedValue({
    qaRequired: true,
    meaning: "SampleVoidRequested",
    meaningText: "I request voiding this sample. It takes effect only after QA signs."
  });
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

  expect(await screen.findByText(/QA approval is required\. Nothing changes until QA signs on their own screen\./)).toBeTruthy();
  const reason = await screen.findByRole("textbox", { name: /Reason for Voiding/ });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })));
  await user.type(reason, "Duplicate");
  await user.click(screen.getByRole("button", { name: "Sign and send to QA" }));
  const signature = within(await screen.findByRole("dialog", { name: /^Electronic signature\s*Void Sample Confirmation$/ }));
  expect(signature.getByText("I request voiding this sample. It takes effect only after QA signs.")).toBeTruthy();
  expect(signature.queryByLabelText(/QA username/i)).toBeNull();
  const fact = (label: string) => signature.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;
  expect(fact("Sample reference")).toBe("RM-7");
  expect(fact("Sample ID")).toBe("#7");
  expect(fact("Item or location")).toBe("Receipt");
  expect(fact("Item type")).toBe("RM");
  expect(fact("Batch number")).toBe("B1");
  expect(fact("Reason for voiding")).toBe("Duplicate");
  expect(signature.queryByText("Control number", { selector: "dt" })).toBeNull();
  expect(signature.getByRole("button", { name: "Sign and send to QA" }).className).toContain("colorError");
  await user.type(signature.getByLabelText(/Password/), "actor-password");
  await user.click(signature.getByRole("button", { name: "Sign and send to QA" }));

  await waitFor(() => expect(ReceiveService.voidSample).toHaveBeenCalledWith(7, "Duplicate", "actor-password", 12, "SampleVoidRequested"));
  expect(await screen.findByText(/Sent for signature\. Nothing has changed yet\./)).toBeTruthy();
  expect(screen.getByText("Message 4 was sending.")).toBeTruthy();
  expect(screen.getByRole("link", { name: "View request" }).getAttribute("href")).toBe("/signature-requests/31");
  expect(onSuccess).not.toHaveBeenCalled();
  expect(onWaiting).toHaveBeenCalledTimes(1);
});

it("reloads sentence and keeps reason when server returns SignatureRequest.MeaningChanged", async () => {
  const user = userEvent.setup();
  const sample = {
    sampleId: 7, version: 12, referenceNumber: "RM-7", displayName: "Receipt", category: "RawMaterial", batchNumber: "B1",
  } as SampleRecord;
  vi.mocked(signatureRequestService.getSampleChangeApproval)
    .mockResolvedValueOnce({
      qaRequired: false,
      meaning: "SampleVoided",
      meaningText: "I void this sample record; it is struck from the register."
    })
    .mockResolvedValueOnce({
      qaRequired: true,
      meaning: "SampleVoidRequested",
      meaningText: "I request voiding this sample. It takes effect only after QA signs."
    });
  const err = new AxiosError("Meaning changed", undefined, undefined, undefined, {
    status: 400,
    statusText: "Bad Request",
    headers: new AxiosHeaders(),
    config: { headers: new AxiosHeaders() },
    data: {
      message: "The sample changed while this window was open.",
      errorDetails: [{ code: "SignatureRequest.MeaningChanged" }]
    }
  });
  vi.mocked(ReceiveService.voidSample).mockRejectedValueOnce(err);

  render(<PinnedLightTheme><MemoryRouter><AuthProvider>
    <VoidSampleConfirmationDialog open sample={sample} onClose={() => undefined} onSuccess={vi.fn()} onWaiting={vi.fn()} />
  </AuthProvider></MemoryRouter></PinnedLightTheme>);

  const reason = await screen.findByRole("textbox", { name: /Reason for Voiding/ });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })));
  expect(screen.queryByText(/QA approval is required/)).toBeNull();
  await user.type(reason, "Keep this reason");
  await waitFor(() => expect(screen.getByRole("button", { name: "Sign & Void" })).toHaveProperty("disabled", false));
  await user.click(screen.getByRole("button", { name: "Sign & Void" }));

  const signature = within(await screen.findByRole("dialog", { name: /^Electronic signature\s*Void Sample Confirmation$/ }));
  expect(signature.getByText("I void this sample record; it is struck from the register.")).toBeTruthy();
  await user.type(signature.getByLabelText(/Password/), "actor-password");
  await user.click(signature.getByRole("button", { name: "Sign and void sample" }));

  expect(await signature.findByText("The sample changed while this window was open.")).toBeTruthy();
  expect(await signature.findByText("I request voiding this sample. It takes effect only after QA signs.")).toBeTruthy();
  await user.click(signature.getByRole("button", { name: "Cancel" }));
  expect((await screen.findByRole("textbox", { name: /Reason for Voiding/ }) as HTMLTextAreaElement).value).toBe("Keep this reason");
});

it("offers Reload on 409, refreshes version, and resubmits with the new version and same reason", async () => {
  const user = userEvent.setup();
  const sample = {
    sampleId: 7, version: 12, referenceNumber: "RM-7", displayName: "Receipt", category: "RawMaterial", batchNumber: "B1",
  } as SampleRecord;
  vi.mocked(signatureRequestService.getSampleChangeApproval).mockResolvedValue({
    qaRequired: true,
    meaning: "SampleVoidRequested",
    meaningText: "I request voiding this sample. It takes effect only after QA signs."
  });
  vi.mocked(ReceiveService.getSample).mockResolvedValueOnce({ ...sample, version: 15 });
  const conflict = new AxiosError("Conflict", undefined, undefined, undefined, {
    status: 409,
    statusText: "Conflict",
    headers: new AxiosHeaders(),
    config: { headers: new AxiosHeaders() },
    data: { message: "Sample changed." }
  });
  vi.mocked(ReceiveService.voidSample)
    .mockRejectedValueOnce(conflict)
    .mockResolvedValueOnce({ kind: "waiting", requestId: 40, deliveryWarning: null, request: { ...waitingDto, id: 40 } });

  render(<PinnedLightTheme><MemoryRouter><AuthProvider>
    <VoidSampleConfirmationDialog open sample={sample} onClose={() => undefined} onSuccess={vi.fn()} onWaiting={vi.fn()} />
  </AuthProvider></MemoryRouter></PinnedLightTheme>);

  const reason = await screen.findByRole("textbox", { name: /Reason for Voiding/ });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" })));
  await user.type(reason, "Same void reason");
  await waitFor(() => expect(screen.getByRole("button", { name: "Sign and send to QA" })).toHaveProperty("disabled", false));
  await user.click(screen.getByRole("button", { name: "Sign and send to QA" }));

  const signature = within(await screen.findByRole("dialog", { name: /^Electronic signature\s*Void Sample Confirmation$/ }));
  await user.type(signature.getByLabelText(/Password/), "pw-1");
  await user.click(signature.getByRole("button", { name: "Sign and send to QA" }));
  await user.click(await signature.findByRole("button", { name: "Reload" }));
  await waitFor(() => expect(ReceiveService.getSample).toHaveBeenCalledWith(7));

  await user.type(signature.getByLabelText(/Password/), "pw-1");
  await user.click(signature.getByRole("button", { name: "Sign and send to QA" }));
  await waitFor(() => expect(ReceiveService.voidSample).toHaveBeenNthCalledWith(2, 7, "Same void reason", "pw-1", 15, "SampleVoidRequested"));
});

const refusal = (status: number, code: string, message: string) =>
  new AxiosError(message, undefined, undefined, undefined, {
    status, statusText: "Refused", headers: new AxiosHeaders(), config: { headers: new AxiosHeaders() },
    data: { success: false, message, errors: null, errorDetails: [{ code, params: {} }] }
  });

async function signVoid(user: ReturnType<typeof userEvent.setup>) {
  const sample = { sampleId: 7, version: 12, referenceNumber: "RM-7", displayName: "Receipt", category: "RawMaterial", batchNumber: "B1" } as SampleRecord;
  vi.mocked(signatureRequestService.getSampleChangeApproval).mockResolvedValue({
    qaRequired: true, meaning: "SampleVoidRequested", meaningText: "I request voiding this sample."
  });
  render(<PinnedLightTheme><MemoryRouter><AuthProvider>
    <VoidSampleConfirmationDialog open sample={sample} onClose={() => undefined} onSuccess={vi.fn()} onWaiting={vi.fn()} />
  </AuthProvider></MemoryRouter></PinnedLightTheme>);
  await user.type(await screen.findByRole("textbox", { name: /Reason for Voiding/ }), "Same void reason");
  await waitFor(() => expect(screen.getByRole("button", { name: "Sign and send to QA" })).toHaveProperty("disabled", false));
  await user.click(screen.getByRole("button", { name: "Sign and send to QA" }));
  const signature = within(await screen.findByRole("dialog", { name: /^Electronic signature\s*Void Sample Confirmation$/ }));
  await user.type(signature.getByLabelText(/Password/), "pw-1");
  await user.click(signature.getByRole("button", { name: "Sign and send to QA" }));
  return signature;
}

it("offers Reload when a request is already waiting", async () => {
  const user = userEvent.setup();
  vi.mocked(ReceiveService.voidSample).mockRejectedValueOnce(
    refusal(400, "SignatureRequest.AlreadyWaiting", "A signature request is already waiting for this record."));
  const signature = await signVoid(user);
  expect(await signature.findByRole("button", { name: "Reload" })).toBeTruthy();
});

it("shows a failed Reload in the signing window, keeps the reason and retries", async () => {
  const user = userEvent.setup();
  vi.mocked(ReceiveService.voidSample).mockRejectedValueOnce(refusal(409, "Concurrency.RecordChanged", "Sample changed."));
  vi.mocked(ReceiveService.getSample).mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ sampleId: 7, version: 15 } as SampleRecord);
  const signature = await signVoid(user);
  await user.click(await signature.findByRole("button", { name: "Reload" }));
  expect(await signature.findByText("The record could not be reloaded. Retry before continuing.")).toBeTruthy();
  await user.type(signature.getByLabelText(/Password/), "pw-1");
  expect(signature.getByRole("button", { name: "Sign and send to QA" })).toHaveProperty("disabled", true);
  await user.click(signature.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(signature.queryByText("The record could not be reloaded. Retry before continuing.")).toBeNull());
  await user.click(signature.getByRole("button", { name: "Cancel" }));
  expect((await screen.findByRole("textbox", { name: /Reason for Voiding/ }) as HTMLTextAreaElement).value).toBe("Same void reason");
});
