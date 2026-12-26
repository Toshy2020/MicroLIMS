import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { identificationService } from "../../services/identificationService";
import { IdentificationDialog } from "./IdentificationDialog";

vi.mock("../../services/identificationService", () => ({
  identificationService: { recordKit: vi.fn(), recordTypedVitek: vi.fn(), getAllowedSimpleTests: vi.fn(), recordSimpleTests: vi.fn() }
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it("requires a typed-entry reason and records the VITEK 2 printout", async () => {
  const user = userEvent.setup();
  const onRecorded = vi.fn();
  vi.mocked(identificationService.recordTypedVitek).mockResolvedValueOnce(undefined);
  render(<PinnedLightTheme><MemoryRouter><IdentificationDialog isolateId={8} isolateNumber="ISO-001" onClose={vi.fn()}
    onRecorded={onRecorded} /></MemoryRouter></PinnedLightTheme>);
  await user.click(screen.getByRole("combobox", { name: "Method" }));
  await user.click(await screen.findByRole("option", { name: "VITEK 2 typed entry" }));
  expect(screen.getByText(/instrument printout/)).toBeTruthy();
  await user.type(screen.getByRole("textbox", { name: "Reported organism name" }), "Reported name");
  await user.type(screen.getByRole("textbox", { name: "Card type" }), "Recorded card");
  const save = screen.getByRole("button", { name: "Save" });
  expect((save as HTMLButtonElement).disabled).toBe(true);
  await user.type(screen.getByRole("textbox", { name: "Manual entry reason" }), "Instrument connection unavailable");
  await user.click(save);
  expect(identificationService.recordTypedVitek).toHaveBeenCalledWith(8, {
    cardType: "Recorded card", reportedName: "Reported name", reason: "Instrument connection unavailable",
    probability: null, bionumber: null, confidenceText: null
  });
  expect(onRecorded).toHaveBeenCalledOnce();
});

it("offers and submits only the simple tests returned by the server", async () => {
  const user = userEvent.setup();
  const onRecorded = vi.fn();
  vi.mocked(identificationService.getAllowedSimpleTests).mockResolvedValueOnce(["Oxidase"]);
  vi.mocked(identificationService.recordSimpleTests).mockResolvedValueOnce(undefined);
  render(<PinnedLightTheme><MemoryRouter><IdentificationDialog isolateId={8} isolateNumber="ISO-001" onClose={vi.fn()}
    onRecorded={onRecorded} /></MemoryRouter></PinnedLightTheme>);
  await user.click(screen.getByRole("combobox", { name: "Method" }));
  await user.click(await screen.findByRole("option", { name: "Gram and simple tests" }));
  expect(identificationService.getAllowedSimpleTests).toHaveBeenCalledWith(8, expect.any(AbortSignal));
  const field = await screen.findByRole("textbox", { name: "Oxidase" });
  expect(screen.queryByRole("textbox", { name: /Gram|Catalase|Coagulase/ })).toBeNull();
  await user.type(field, "Observed");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(identificationService.recordSimpleTests).toHaveBeenCalledWith(8, {
    tests: [{ testType: "Oxidase", result: "Observed", morphology: null }], reportedName: null
  });
  expect(onRecorded).toHaveBeenCalledOnce();
});
