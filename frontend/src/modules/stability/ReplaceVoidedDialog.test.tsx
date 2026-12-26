import { afterEach, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReplaceVoidedInput } from "../../services/stabilityService";
import { CloseMissedDialog, ReplaceVoidedDialog } from "./ReplaceVoidedDialog";
import { chamber, pull, refusal, renderStability } from "./testFixtures";

afterEach(() => localStorage.clear());

const voided = { ...pull, status: "Pulled" as const, sampleId: 31, sampleVoided: true, sampleReference: "FP0936019", canReplaceVoided: true };

function renderReplace(overrides: Partial<typeof voided> = {}, options: { canManage?: boolean; calibrationCurrent?: boolean; onReplace?: (input: ReplaceVoidedInput) => Promise<void> } = {}) {
  const onReplace = vi.fn(options.onReplace ?? (async () => undefined));
  renderStability(<ReplaceVoidedDialog facts={[]} pull={{ ...voided, ...overrides }} chambers={[{ ...chamber, calibrationCurrent: options.calibrationCurrent ?? true }]}
    canManage={options.canManage ?? true} lateMeaning="Server late statement" justificationMeaning="Server calibration statement"
    onReplace={onReplace} onClose={vi.fn()} />);
  return onReplace;
}

async function fillChamber(user: ReturnType<typeof userEvent.setup>) {
  const dialog = within(await screen.findByRole("dialog"));
  await user.selectOptions(dialog.getByRole("combobox", { name: "Chamber" }), "24");
  await user.type(dialog.getByRole("spinbutton", { name: "Units taken" }), "2");
  return dialog;
}

it("replaces inside the window without a signature and names the voided sample", async () => {
  const user = userEvent.setup();
  const onReplace = renderReplace();
  const dialog = await fillChamber(user);
  expect(dialog.getByText("Replaces voided sample FP0936019")).toBeTruthy();
  expect(dialog.queryByLabelText("Reason for the late replacement", { exact: false })).toBeNull();
  await user.click(dialog.getByRole("button", { name: "Replace voided sample" }));
  await waitFor(() => expect(onReplace).toHaveBeenCalledWith({ equipmentId: 24, unitsTaken: 2 }));
});

it("formats windowEnd as a calendar date in the late replacement warning", async () => {
  vi.stubEnv("TZ", "America/Los_Angeles");
  try {
    renderReplace({ replaceNeedsLateReason: true, windowEnd: "2036-09-10" });
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(/10 Sept 2036/)).toBeTruthy();
    expect(dialog.queryByText(/2036-09-10/)).toBeNull();
  } finally {
    vi.unstubAllEnvs();
  }
});

it("asks for the late reason and a password after the window and keeps the input when the server refuses", async () => {
  const user = userEvent.setup();
  const onReplace = vi.fn<(input: ReplaceVoidedInput) => Promise<void>>().mockRejectedValueOnce(refusal("The signature was not applied.")).mockResolvedValue(undefined);
  renderReplace({ replaceNeedsLateReason: true }, { onReplace });
  const dialog = await fillChamber(user);
  expect(dialog.getByRole("button", { name: "Continue" }).hasAttribute("disabled")).toBe(true);
  await user.type(dialog.getByLabelText("Reason for the late replacement", { exact: false }), "Door fault");
  await user.click(dialog.getByRole("button", { name: "Continue" }));
  expect(await screen.findByText("Server late statement")).toBeTruthy();
  await user.type(within(screen.getByRole("dialog")).getByLabelText("Password", { exact: false }), "wrong");
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Sign" }));
  expect(await screen.findByText("The signature was not applied.")).toBeTruthy();
  expect(onReplace).toHaveBeenCalledWith({ equipmentId: 24, unitsTaken: 2, password: "wrong", lateReason: "Door fault" });

  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
  const again = within(await screen.findByRole("dialog"));
  expect((again.getByLabelText("Reason for the late replacement", { exact: false }) as HTMLTextAreaElement).value).toBe("Door fault");
  expect((again.getByRole("spinbutton", { name: "Units taken" }) as HTMLInputElement).value).toBe("2");
});

it("sends both reasons with one password for a late pull from an expired chamber", async () => {
  const user = userEvent.setup();
  const onReplace = renderReplace({ replaceNeedsLateReason: true }, { calibrationCurrent: false });
  const dialog = await fillChamber(user);
  await user.type(dialog.getByLabelText("Reason for the late replacement", { exact: false }), "Door fault");
  await user.type(dialog.getByLabelText("Calibration justification", { exact: false }), "Certificate pending");
  await user.click(dialog.getByRole("button", { name: "Continue" }));
  expect(await screen.findByText("Server late statement Server calibration statement")).toBeTruthy();
  await user.type(within(screen.getByRole("dialog")).getByLabelText("Password", { exact: false }), "secret");
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Sign" }));
  await waitFor(() => expect(onReplace).toHaveBeenCalledWith({
    equipmentId: 24, unitsTaken: 2, password: "secret", lateReason: "Door fault", justification: "Certificate pending"
  }));
});

it("locks a late replacement for a user who cannot sign", async () => {
  const user = userEvent.setup();
  const onReplace = renderReplace({ replaceNeedsLateReason: true }, { canManage: false });
  const dialog = await fillChamber(user);
  await user.type(dialog.getByLabelText("Reason for the late replacement", { exact: false }), "Door fault");
  expect(dialog.getByText("The pull window has closed. A Section Head must sign the late replacement.")).toBeTruthy();
  expect(dialog.getByRole("button", { name: "Continue" }).hasAttribute("disabled")).toBe(true);
  expect(onReplace).not.toHaveBeenCalled();
});

it("closes the time point as missed after a reason and a password, and keeps the reason after a refusal", async () => {
  const user = userEvent.setup();
  const onConfirm = vi.fn().mockRejectedValueOnce(refusal("The signature was not applied.")).mockResolvedValue(undefined);
  renderStability(<CloseMissedDialog facts={[]} meaning="Server closed as missed statement" onClose={vi.fn()} onConfirm={onConfirm} />);
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByRole("button", { name: "Continue" }).hasAttribute("disabled")).toBe(true);
  await user.type(dialog.getByLabelText("Reason no replacement is possible", { exact: false }), "No units left");
  await user.click(dialog.getByRole("button", { name: "Continue" }));
  expect(await screen.findByText("Server closed as missed statement")).toBeTruthy();
  await user.type(within(screen.getByRole("dialog")).getByLabelText("Password", { exact: false }), "wrong");
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Sign" }));
  expect(await screen.findByText("The signature was not applied.")).toBeTruthy();
  expect(onConfirm).toHaveBeenCalledWith("No units left", "wrong");
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
  expect((within(await screen.findByRole("dialog")).getByLabelText("Reason no replacement is possible", { exact: false }) as HTMLTextAreaElement).value)
    .toBe("No units left");
});

it("names the voided retest sample, not the pulled sample, when the retest is the reason", async () => {
  renderReplace({ sampleVoided: false, retestSampleVoided: true, voidedRetestReference: "FP0936077" });
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText("Replaces a pull whose retest sample FP0936077 was voided")).toBeTruthy();
  expect(dialog.queryByText("Replaces voided sample FP0936019")).toBeNull();
});
