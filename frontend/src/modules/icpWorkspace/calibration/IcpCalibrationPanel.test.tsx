import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { IcpCalibrationPanel } from "./IcpCalibrationPanel";
import type { IcpRunDto } from "../types";

vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn().mockResolvedValue({ SuitabilityRunPerformed: "Recorded SuitabilityRunPerformed" })
}));

vi.mock("../../inventory/materials/services/MaterialService", () => ({
  MaterialService: { getUsableReferenceStandards: vi.fn().mockResolvedValue([]) }
}));

afterEach(cleanup);

it("shows the recorded meaning and the details of the action", async () => {
  const user = userEvent.setup();
  const run = {
    id: 1,
    code: "ICP-RUN-1",
    equipmentCode: "ICP-01",
    equipmentName: "Avio 500",
    status: "Open",
    evidence: [],
    calibration: { code: "CAL-1", status: "Pending", elements: [{ id: 1, symbol: "As", correlationR: 0.9998, passed: true }] },
    canConfirmCalibration: true
  } as unknown as IcpRunDto;
  render(
    <MemoryRouter><AuthProvider><PinnedLightTheme>
      <IcpCalibrationPanel run={run} canOperate onRunUpdated={vi.fn()} />
    </PinnedLightTheme></AuthProvider></MemoryRouter>
  );
  await user.click(screen.getByRole("button", { name: /confirm calibration/i }));
  const dialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Confirm calibration$/ });
  expect(dialog.textContent).toContain("Recorded SuitabilityRunPerformed");
  expect(dialog.textContent).toContain("ICP-RUN-1");
  expect(dialog.textContent).toContain("CAL-1");
  expect(dialog.textContent).toContain("ICP-01: Avio 500");
  expect(dialog.textContent).toContain("As (0.9998)");
  expect(dialog.textContent).not.toContain("I confirm the ICP-OES is calibrated");
  expect(screen.getByRole("button", { name: "Sign and confirm" })).toBeTruthy();
});

it("renders Confirmed calibration as green with a tick via IcpStatusBadge", () => {
  const run = { id: 1, status: "Open", evidence: [], calibration: { status: "Confirmed", elements: [] }, canConfirmCalibration: false } as unknown as IcpRunDto;
  render(
    <MemoryRouter><AuthProvider><PinnedLightTheme>
      <IcpCalibrationPanel run={run} canOperate onRunUpdated={vi.fn()} />
    </PinnedLightTheme></AuthProvider></MemoryRouter>
  );
  const pill = screen.getByText("Confirmed").closest("[data-status-tone]") as HTMLElement;
  expect(pill.getAttribute("data-status-tone")).toBe("notDetected");
  expect(pill.querySelector("svg")?.getAttribute("data-status-shape")).toBe("done");
});
