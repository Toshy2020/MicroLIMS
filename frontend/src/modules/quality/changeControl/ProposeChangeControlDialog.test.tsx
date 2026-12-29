import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import userEvent from "@testing-library/user-event";

const http = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn()
}));
vi.mock("../../../services/apiClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../services/apiClient")>();
  return { ...actual, apiClient: http };
});

import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { qualityService } from "../../../services/qualityService";
import { ProposeChangeControlDialog } from "./ProposeChangeControlDialog";
import { refusal } from "../testFixtures";
import { ok, serveLookups } from "../steps/stepTestUtils";

const SEARCH = {
  query: "Incub",
  totalMatches: 4,
  executionTimeMs: 1,
  categories: [
    {
      categoryName: "ConfiguredEquipment",
      count: 1,
      items: [{ id: 31, entityType: "ConfiguredEquipment", title: "Incubator 3 / INC-3", subtitle: "INC-3", status: "", matchedField: "", matchedValue: "", badgeColor: "", navigationTarget: "" }]
    },
    {
      // The instrument register: other instruments may have the same ids, so it is never offered here.
      categoryName: "Equipment",
      count: 1,
      items: [{ id: 4, entityType: "Equipment", title: "Incubator 3", subtitle: "Room 2", status: "", matchedField: "", matchedValue: "", badgeColor: "", navigationTarget: "" }]
    },
    {
      categoryName: "Specifications",
      count: 1,
      items: [{ id: 7, entityType: "Specification", title: "Spec: ITM-1 \u2022 TST-1 \u2022 Incubation limit", subtitle: "Plate item", status: "Active", matchedField: "", matchedValue: "", badgeColor: "", navigationTarget: "" }]
    },
    {
      categoryName: "Test Definitions",
      count: 1,
      items: [{ id: 9, entityType: "TestDefinition", title: "Test: TST-1", subtitle: "Incubation count", status: "Active", matchedField: "", matchedValue: "", badgeColor: "", navigationTarget: "" }]
    }
  ]
};

function renderDialog(onCreated = vi.fn().mockResolvedValue(undefined), onClose = vi.fn()) {
  render(
    <PinnedLightTheme>
      <MemoryRouter>
        <ProposeChangeControlDialog open onClose={onClose} onCreated={onCreated} />
      </MemoryRouter>
    </PinnedLightTheme>
  );
  return { onCreated, onClose };
}

async function fillBasics(user: ReturnType<typeof userEvent.setup>) {
  const dialog = await screen.findByRole("dialog");
  await user.type(within(dialog).getByLabelText(/^Title/), "Move incubators");
  await user.type(within(dialog).getByLabelText(/^What changes/), "Two incubators move to room 4");
  await user.type(within(dialog).getByLabelText(/^Why/), "Room 2 is being renovated");
  return dialog;
}

describe("ProposeChangeControlDialog", () => {
  beforeEach(() => {
    serveLookups(http, {
      "/org/my-sections": () => ok([{ sectionId: 1, sectionCode: "MIC", sectionName: "Microbiology", departmentId: 1, departmentCode: "QC", departmentName: "QC" }]),
      "/search/global": () => ok(SEARCH)
    });
    http.post.mockImplementation(() => ok({ id: 21, version: 1, record: { id: 21, number: "CC-2026-0003" } }));
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it("proposes with the section, the owner and the affected records found with the search", async () => {
    const user = userEvent.setup();
    const { onCreated } = renderDialog();

    const dialog = await fillBasics(user);
    await user.click(within(dialog).getByRole("combobox", { name: /^Laboratory section/ }));
    await user.click(await screen.findByRole("option", { name: "Microbiology" }));
    await user.click(within(dialog).getByRole("combobox", { name: /^Owner/ }));
    await user.click(await screen.findByRole("option", { name: "Sam Head (shead)" }));
    await user.click(within(dialog).getByRole("combobox", { name: /^Kind of record/ }));
    await user.click(await screen.findByRole("option", { name: "Equipment" }));
    await user.type(within(dialog).getByLabelText("Search for the record"), "Incub");
    await user.click(await within(dialog).findByRole("button", { name: "Choose Incubator 3 / INC-3" }));
    expect(within(dialog).queryByRole("button", { name: "Choose Incubator 3" })).toBeNull();
    expect(within(dialog).getByText("Equipment: Incubator 3 / INC-3")).toBeTruthy();
    expect(http.get).toHaveBeenCalledWith("/search/global", expect.objectContaining({
      params: expect.objectContaining({ category: "ConfiguredEquipment" })
    }));

    await user.click(within(dialog).getByRole("button", { name: "Propose" }));

    await waitFor(() => {
      expect(http.post).toHaveBeenCalledWith("/quality/change-controls", {
        title: "Move incubators",
        description: "Two incubators move to room 4",
        reason: "Room 2 is being renovated",
        sectionId: 1,
        affected: [{ targetType: "Equipment", targetId: 31, newRecordCode: null }],
        ownerUserId: 8
      });
    });
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect(onCreated.mock.calls[0][0].record.number).toBe("CC-2026-0003");
  });

  it("offers specifications and test definitions from the search and lists them as affected records", async () => {
    const user = userEvent.setup();
    renderDialog();
    const specButton = "Choose Spec: ITM-1 \u2022 TST-1 \u2022 Incubation limit";

    const dialog = await fillBasics(user);
    await user.click(within(dialog).getByRole("combobox", { name: /^Kind of record/ }));
    await user.click(await screen.findByRole("option", { name: "Specification" }));
    await user.type(within(dialog).getByLabelText("Search for the record"), "Incub");
    expect(await within(dialog).findByRole("button", { name: specButton })).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Choose Test: TST-1" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Choose Incubator 3" })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: specButton }));

    await user.click(within(dialog).getByRole("combobox", { name: /^Kind of record/ }));
    await user.click(await screen.findByRole("option", { name: "Test definition" }));
    await user.type(within(dialog).getByLabelText("Search for the record"), "Incub");
    await user.click(await within(dialog).findByRole("button", { name: "Choose Test: TST-1" }));
    expect(within(dialog).queryByRole("button", { name: specButton })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Propose" }));

    await waitFor(() => {
      expect(http.post).toHaveBeenCalledWith("/quality/change-controls", {
        title: "Move incubators",
        description: "Two incubators move to room 4",
        reason: "Room 2 is being renovated",
        sectionId: null,
        affected: [
          { targetType: "Specification", targetId: 7, newRecordCode: null },
          { targetType: "TestDefinition", targetId: 9, newRecordCode: null }
        ],
        ownerUserId: null
      });
    });
  });

  it("proposes for the whole site with no owner chosen (the server uses the proposer) and a new affected record", async () => {
    const user = userEvent.setup();
    renderDialog();

    const dialog = await fillBasics(user);
    await user.click(within(dialog).getByRole("radio", { name: "New record" }));
    await user.type(within(dialog).getByLabelText("Planned code or name"), "TD-NEW-PH");
    await user.click(within(dialog).getByRole("button", { name: "Add new record" }));
    await user.click(within(dialog).getByRole("button", { name: "Propose" }));

    await waitFor(() => {
      expect(http.post).toHaveBeenCalledWith("/quality/change-controls", {
        title: "Move incubators",
        description: "Two incubators move to room 4",
        reason: "Room 2 is being renovated",
        sectionId: null,
        affected: [{ targetType: "TestDefinition", targetId: null, newRecordCode: "TD-NEW-PH" }],
        ownerUserId: null
      });
    });
  });

  it.each([
    [14, "WaterSamplingConfiguration", "Water limit (point + test)"],
    [15, "RoomTestConfiguration", "EM limit (room + test)"],
    [16, "MachinePartConfiguration", "Cleaning location"],
    [17, "HplcMethod", "HPLC/GC method"],
    [18, "WaterSamplingPoint", "Water sampling point"],
    [19, "Room", "Room"]
  ] as const)("searches affected target %i (%s) and submits the selected ID", async (typeId, targetType, label) => {
    const user = userEvent.setup();
    const search = vi.spyOn(qualityService, "searchChangeControlTargets");
    serveLookups(http, {
      "/search/global": () => ok({
        query: "Config",
        totalMatches: 1,
        executionTimeMs: 1,
        categories: [{
          categoryName: targetType,
          count: 1,
          items: [{ ...SEARCH.categories[0].items[0], id: 42, entityType: targetType, title: "Configuration 42" }]
        }]
      })
    });
    renderDialog();
    const dialog = await fillBasics(user);
    await user.click(within(dialog).getByRole("combobox", { name: "Kind of record" }));
    await user.click(await screen.findByRole("option", { name: label }));
    await user.type(within(dialog).getByLabelText("Search for the record"), "Config");
    await user.click(await within(dialog).findByRole("button", { name: "Choose Configuration 42" }));

    expect(search).toHaveBeenCalledWith(typeId, "Config", 10, expect.any(AbortSignal));
    expect(http.get).toHaveBeenCalledWith("/search/global", {
      params: { q: "Config", category: targetType, limit: 10 },
      signal: expect.any(AbortSignal)
    });
    expect(within(dialog).getByText(label + ": Configuration 42")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Propose" }));
    expect(http.post).toHaveBeenCalledWith("/quality/change-controls", expect.objectContaining({
      affected: [{ targetType, targetId: 42, newRecordCode: null }]
    }));
  });

  it("offers planned codes for limits and methods and hides the two ID-only location types", async () => {
    const user = userEvent.setup();
    renderDialog();
    const dialog = await fillBasics(user);
    await user.click(within(dialog).getByRole("radio", { name: "New record" }));
    await user.click(within(dialog).getByRole("combobox", { name: "Kind of new record" }));
    const options = await screen.findByRole("listbox");

    for (const label of ["Water limit (point + test)", "EM limit (room + test)", "Cleaning location", "HPLC/GC method"]) {
      expect(within(options).getByRole("option", { name: label })).toBeTruthy();
    }
    expect(within(options).queryByRole("option", { name: "Water sampling point" })).toBeNull();
    expect(within(options).queryByRole("option", { name: "Room" })).toBeNull();

    await user.click(within(options).getByRole("option", { name: "HPLC/GC method" }));
    expect(within(dialog).getByText("Use laboratory section ID:method abbreviation.")).toBeTruthy();
    await user.type(within(dialog).getByLabelText("Planned code or name"), "4:GC-01");
    await user.click(within(dialog).getByRole("button", { name: "Add new record" }));
    await user.click(within(dialog).getByRole("button", { name: "Propose" }));
    expect(http.post).toHaveBeenCalledWith("/quality/change-controls", expect.objectContaining({
      affected: [{ targetType: "HplcMethod", targetId: null, newRecordCode: "4:GC-01" }]
    }));
  });

  it("removes an affected record from the list before proposing", async () => {
    const user = userEvent.setup();
    renderDialog();

    const dialog = await fillBasics(user);
    await user.click(within(dialog).getByRole("radio", { name: "New record" }));
    await user.type(within(dialog).getByLabelText("Planned code or name"), "TD-NEW-PH");
    await user.click(within(dialog).getByRole("button", { name: "Add new record" }));
    await user.click(within(dialog).getByRole("button", { name: "Remove Test definition: TD-NEW-PH" }));

    expect(within(dialog).queryByText("Test definition: TD-NEW-PH")).toBeNull();
  });

  it("cannot be submitted without a title, a description and a reason", async () => {
    renderDialog();

    const dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByRole("button", { name: "Propose" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps the dialog open and shows the server's refusal", async () => {
    const user = userEvent.setup();
    http.post.mockRejectedValue(refusal("Select an active Section Head or QC Manager in the change control's section as the owner."));
    const { onCreated } = renderDialog();

    const dialog = await fillBasics(user);
    await user.click(within(dialog).getByRole("button", { name: "Propose" }));

    expect(await within(dialog).findByText("Select an active Section Head or QC Manager in the change control's section as the owner.")).toBeTruthy();
    expect(onCreated).not.toHaveBeenCalled();
  });
});
