import { afterEach, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { stabilityService } from "../../services/stabilityService";
import type { Amendment, ProtocolDetail, StabilitySpecification } from "../../services/stabilityService";
import { AmendmentDialog } from "./AmendmentDialog";
import { detail, renderStability } from "./testFixtures";

afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

const baseSpec: StabilitySpecification = {
  id: 101, version: 1, itemId: 3, testCode: "ASSAY", alertLimit: "", actionLimit: "", specLimit: "95.0 – 105.0 %", unit: "%",
  dilutionFactor: null, parameterName: "Assay", displayOrder: 1, limitType: "Range", referenceStandard: null,
  lowerLimit: 95, upperLimit: 105, lowerInclusive: true, upperInclusive: true,
  target: null, tolerance: null, toleranceMode: null, expectedResultText: null, expectedState: null,
  sampleQuantity: null, sampleQuantityUnit: null, resultBasis: null, labelClaim: null, labelClaimUnit: null,
  dosageForm: null, hplcMethodAnalyteId: null, icpTestElementId: null, hplcMethodImpurityId: null,
  productionStageRole: "Stability", grade: null, relatedSubstanceRow: null,
  isRetired: false, retiredAt: null, retiredByUserId: null, stages: []
};

const amendmentStub: Amendment = {
  id: 9, protocolId: 42, number: 1, reason: "Tighten limits", change: {}, status: "Draft",
  authoredByUserId: null, authoredAtUtc: null, authorSignatureId: null,
  approvedByUserId: null, approvedAtUtc: null, approvalSignatureId: null, version: 7
};

it("validates and adds a new limit row with limit-type fields", async () => {
  const user = userEvent.setup();
  const create = vi.spyOn(stabilityService, "createAmendment").mockResolvedValue(amendmentStub);
  const save = vi.spyOn(stabilityService, "saveAmendment").mockResolvedValue(amendmentStub);
  const protocolDetail: ProtocolDetail = {
    ...detail,
    testCodes: ["ASSAY", "APPEAR"],
    limitSets: [{ id: 10, sequence: 1, createdByAmendmentId: null, effectiveFromUtc: "2036-09-01T00:00:00Z" }],
    limits: [{ limitSetId: 10, specification: baseSpec }]
  };

  renderStability(<AmendmentDialog detail={protocolDetail} close={vi.fn()} changed={vi.fn()} />, ["Stability.Manage"]);
  const dialog = within(await screen.findByRole("dialog"));
  await user.type(dialog.getByLabelText("Reason", { exact: false }), "Tighten limits");
  await user.selectOptions(dialog.getByRole("combobox", { name: "Change" }), "limits");

  await user.selectOptions(dialog.getByRole("combobox", { name: "Test" }), "APPEAR");
  await user.type(dialog.getByRole("textbox", { name: /Parameter/u }), "Appearance");
  await user.selectOptions(dialog.getByRole("combobox", { name: "Limit type" }), "Qualitative");
  await user.click(dialog.getByRole("button", { name: "Add change to amendment" }));
  expect(dialog.getByText("Expected result text is required for Qualitative specifications.")).toBeTruthy();

  await user.selectOptions(dialog.getByRole("combobox", { name: "Limit type" }), "TargetWithTolerance");
  await user.type(dialog.getByRole("spinbutton", { name: /Target/u }), "100");
  await user.type(dialog.getByRole("spinbutton", { name: /Tolerance/u }), "0");
  expect(dialog.getByText("Tolerance must be greater than zero.")).toBeTruthy();

  const tolerance = dialog.getByRole("spinbutton", { name: /Tolerance/u });
  await user.clear(tolerance);
  await user.type(tolerance, "5");
  await user.selectOptions(dialog.getByRole("combobox", { name: /Mode/u }), "Percent");
  await user.type(dialog.getByRole("textbox", { name: "Unit" }), "%");
  await user.type(dialog.getByRole("textbox", { name: "Reference Standard" }), "USP <1>");
  await user.click(dialog.getByRole("button", { name: "Save amendment" }));

  expect(create).toHaveBeenCalledWith(42, "Tighten limits");
  expect(save).toHaveBeenCalledWith(9, 7, {
    limits: [{
      replacesSpecificationId: null,
      row: expect.objectContaining({
        testCode: "APPEAR", parameterName: "Appearance", limitType: "TargetWithTolerance",
        target: 100, tolerance: 5, toleranceMode: "Percent", unit: "%", referenceStandard: "USP <1>"
      })
    }]
  });
});

it("lists only current-set limits labeled with set sequence and replaces the selected row", async () => {
  const user = userEvent.setup();
  vi.spyOn(stabilityService, "createAmendment").mockResolvedValue(amendmentStub);
  const save = vi.spyOn(stabilityService, "saveAmendment").mockResolvedValue(amendmentStub);
  const protocolDetail: ProtocolDetail = {
    ...detail,
    limitSets: [
      { id: 10, sequence: 1, createdByAmendmentId: null, effectiveFromUtc: "2036-09-01T00:00:00Z" },
      { id: 11, sequence: 2, createdByAmendmentId: 8, effectiveFromUtc: "2036-09-05T00:00:00Z" }
    ],
    limits: [
      { limitSetId: 10, specification: { ...baseSpec, id: 101, parameterName: "Old Assay", specLimit: "90.0 – 110.0 %" } },
      { limitSetId: 11, specification: { ...baseSpec, id: 202, parameterName: "Current Assay", specLimit: "95.0 – 105.0 %" } }
    ]
  };

  renderStability(<AmendmentDialog detail={protocolDetail} close={vi.fn()} changed={vi.fn()} />, ["Stability.Manage"]);
  const dialog = within(await screen.findByRole("dialog"));
  await user.type(dialog.getByLabelText("Reason", { exact: false }), "Update set 2");
  await user.selectOptions(dialog.getByRole("combobox", { name: "Change" }), "limits");

  const replaceSelect = dialog.getByRole("combobox", { name: "Limit row to replace (limit set 2)" });
  const options = within(replaceSelect).getAllByRole("option").map(o => o.textContent);
  expect(options).toContain("ASSAY · Current Assay · 95.0 – 105.0 %");
  expect(options.some(text => text?.includes("Old Assay"))).toBe(false);

  await user.selectOptions(replaceSelect, "202");
  const upper = dialog.getByRole("spinbutton", { name: /Upper limit/u });
  await user.clear(upper);
  await user.type(upper, "103");
  await user.click(dialog.getByRole("button", { name: "Save amendment" }));

  expect(save).toHaveBeenCalledWith(9, 7, {
    limits: [{
      replacesSpecificationId: 202,
      row: expect.objectContaining({
        testCode: "ASSAY", parameterName: "Current Assay", limitType: "Range", lowerLimit: 95, upperLimit: 103, unit: "%"
      })
    }]
  });
});

it("distinguishes study conditions with identical pack and orientation using the condition label", async () => {
  const user = userEvent.setup();
  const protocolDetail: ProtocolDetail = {
    ...detail,
    conditions: [
      { id: 31, storageConditionId: 8, conditionLabel: "25 C / 60% RH", pack: "Blister", orientation: "Upright", unitsPerPullSpare: 1 },
      { id: 32, storageConditionId: 9, conditionLabel: "40 C / 75% RH", pack: "Blister", orientation: "Upright", unitsPerPullSpare: 1 }
    ]
  };

  renderStability(<AmendmentDialog detail={protocolDetail} close={vi.fn()} changed={vi.fn()} />, ["Stability.Manage"]);
  const dialog = within(await screen.findByRole("dialog"));
  await user.selectOptions(dialog.getByRole("combobox", { name: "Change" }), "discontinueConditions");

  const conditionSelect = dialog.getByRole("combobox", { name: "Storage condition" });
  const labels = within(conditionSelect).getAllByRole("option").map(o => o.textContent);
  expect(labels).toContain("25 C / 60% RH / Blister / Upright");
  expect(labels).toContain("40 C / 75% RH / Blister / Upright");
});
