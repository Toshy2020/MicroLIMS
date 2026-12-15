import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { SystemSuitabilityPanel } from "./SystemSuitabilityPanel";
import type { HplcRunDto } from "../types";

vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn().mockResolvedValue({ SuitabilityRunPerformed: "Recorded SuitabilityRunPerformed" })
}));

vi.mock("../../inventory/materials/services/MaterialService", () => ({
  MaterialService: { getUsableReferenceStandards: vi.fn().mockResolvedValue([]) }
}));
vi.mock("../services/HplcWorkspaceService", () => ({ HplcWorkspaceService: { saveSst: vi.fn().mockResolvedValue(null) } }));

vi.mock("../../../services/masterDataOptions", () => ({ masterDataOptions: { getEquipment: vi.fn().mockResolvedValue([]) } }));

const runOf = (patch: Partial<HplcRunDto>) =>
  ({
    id: 1,
    status: "Open",
    evidence: [],
    samples: [],
    mobilePhases: [],
    canConfirmSst: false,
    canAssignSamples: false,
    resultMode: "Assay",
    sst: {
      id: 1,
      status: "Pending",
      analytes: [{ id: 1, hplcMethodAnalyteId: 10, analyteName: "Principal", injections: [] }]
    },
    ...patch
  }) as unknown as HplcRunDto;

const renderPanel = (run: HplcRunDto) =>
  render(
    <MemoryRouter><AuthProvider><PinnedLightTheme>
      <SystemSuitabilityPanel run={run} method={null} canOperate onRunUpdated={vi.fn()} />
    </PinnedLightTheme></AuthProvider></MemoryRouter>
  );

afterEach(cleanup);

describe("SystemSuitabilityPanel reads the mode from the run", () => {
  it("does not demand a weight on a related-substances run while the method is not loaded", async () => {
    renderPanel(runOf({ resultMode: "RelatedSubstances" }));
    expect(await screen.findByText("Not required for this method (optional)")).toBeTruthy();
  });

  it("demands a weight on an assay run", async () => {
    renderPanel(runOf({ resultMode: "Assay" }));
    expect(await screen.findByText("Weighed on analytical balance")).toBeTruthy();
  });

  it("shows the internal standard name from the run", async () => {
    renderPanel(runOf({ internalStandardName: "Benzoic acid" }));
    expect((await screen.findAllByText(/Benzoic acid/)).length).toBeGreaterThan(0);
  });
});

it("shows the recorded SST meaning after saving the run", async () => {
  renderPanel(runOf({ canConfirmSst: true, sst: { id: 1, status: "Pending", analytes: [] } as unknown as HplcRunDto["sst"] }));
  await userEvent.click(screen.getByRole("button", { name: /confirm system suitability/i }));
  expect((await screen.findByText("Recorded SuitabilityRunPerformed")).closest('[role="alert"]')).toBeTruthy();
  expect(screen.getByText("I confirm that the system suitability results meet the method acceptance criteria and the standard integration report has been verified.").closest('[role="alert"]')).toBeNull();
});
