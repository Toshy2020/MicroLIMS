import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { retentionService } from "../../services/retentionService";
import { RegisterRetainedPortionDialog } from "./RegisterRetainedPortionDialog";
import { refusal, renderRetention, retainedDetail, sampleLocationBox } from "./testFixtures";

beforeEach(() => {
  vi.spyOn(retentionService, "listLocations").mockResolvedValue([sampleLocationBox]);
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

it("registers a retained portion from a sample and displays server refusal on duplicate", async () => {
  const user = userEvent.setup();
  const onSuccess = vi.fn();
  vi.spyOn(retentionService, "getWritableSectionsForSample").mockResolvedValue([
    { id: 2, code: "FP", name: "Physicochemical" }
  ]);
  const registerSample = vi
    .spyOn(retentionService, "registerSample")
    .mockRejectedValueOnce(refusal("A retained sample is already registered for this sample."))
    .mockResolvedValueOnce(retainedDetail);

  renderRetention(
    <RegisterRetainedPortionDialog
      open
      sampleId={100}
      sampleRef="WAT-2026-0100"
      sections={[
        {
          sectionId: 2,
          sectionCode: "FP",
          sectionName: "Physicochemical",
          status: "Approved",
          canView: true,
          reviewedByName: null,
          reviewedAt: null,
          approvedByName: null,
          approvedAt: null,
          approvalDecision: null,
          certificateRemarks: null,
          coaAvailable: true,
          closedByName: null,
          closedAt: null,
          closeReason: null, signatures: []
        }
      ]}
      onClose={vi.fn()}
      onSuccess={onSuccess}
    />,
    ["Retention.View", "Retention.Move"]
  );

  const dialog = within(await screen.findByRole("dialog"));
  await user.type(dialog.getByRole("spinbutton", { name: /Quantity/i }), "250");
  await user.selectOptions(dialog.getByRole("combobox", { name: /Unit/i }), "mL");
  await user.selectOptions(dialog.getByRole("combobox", { name: /Storage location/i }), "2");
  await user.type(await dialog.findByRole("textbox", { name: /Grid position/i }), "C4");
  await user.click(dialog.getByRole("button", { name: "Register" }));

  expect((await dialog.findByRole("alert")).textContent).toContain("already registered");

  await user.click(dialog.getByRole("button", { name: "Register" }));
  expect(registerSample).toHaveBeenLastCalledWith({
    sampleId: 100,
    quantity: 250,
    unit: "mL",
    locationId: 2,
    position: "C4",
    sectionId: 2
  });
  expect(onSuccess).toHaveBeenCalled();
});

it("offers only writable sections and shows section selector when summary.sections is empty", async () => {
  const user = userEvent.setup();
  const onSuccess = vi.fn();
  vi.spyOn(retentionService, "getWritableSectionsForSample").mockResolvedValue([
    { id: 3, code: "MICRO", name: "Microbiology" }
  ]);
  const registerSample = vi.spyOn(retentionService, "registerSample").mockResolvedValue(retainedDetail);

  renderRetention(
    <RegisterRetainedPortionDialog
      open
      sampleId={101}
      sampleRef="PEND-2026-0101"
      sections={[]}
      onClose={vi.fn()}
      onSuccess={onSuccess}
    />,
    ["Retention.View", "Retention.Move"]
  );

  const dialog = within(await screen.findByRole("dialog"));
  // Even with 1 writable section, selector is shown when summary.sections is empty because server requires SectionId
  const sectionSelect = (await dialog.findByRole("combobox", { name: /Laboratory section/i })) as HTMLSelectElement;
  expect(sectionSelect.value).toBe("3");

  await user.type(dialog.getByRole("spinbutton", { name: /Quantity/i }), "15");
  await user.click(dialog.getByRole("button", { name: "Register" }));
  expect(registerSample).toHaveBeenCalledWith({
    sampleId: 101,
    quantity: 15,
    unit: "g",
    locationId: null,
    position: null,
    sectionId: 3
  });
});

it("disables registration and explains when a ViewAll non-member has no writable sections", async () => {
  vi.spyOn(retentionService, "getWritableSectionsForSample").mockResolvedValue([]);

  renderRetention(
    <RegisterRetainedPortionDialog
      open
      sampleId={102}
      sampleRef="FP-2026-0102"
      sections={[
        {
          sectionId: 2,
          sectionCode: "FP",
          sectionName: "Physicochemical",
          status: "Approved",
          canView: true,
          reviewedByName: null,
          reviewedAt: null,
          approvedByName: null,
          approvedAt: null,
          approvalDecision: null,
          certificateRemarks: null,
          coaAvailable: true,
          closedByName: null,
          closedAt: null,
          closeReason: null, signatures: []
        }
      ]}
      onClose={vi.fn()}
      onSuccess={vi.fn()}
    />,
    ["Retention.View", "Retention.Move", "Sections.ViewAll"]
  );

  const dialog = within(await screen.findByRole("dialog"));
  expect(
    await dialog.findByText(/You are not assigned to any laboratory section that can register a retained portion/i)
  ).toBeTruthy();
  expect((dialog.getByRole("button", { name: "Register" }) as HTMLButtonElement).disabled).toBe(true);
});
