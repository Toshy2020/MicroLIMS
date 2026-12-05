import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../contexts/AuthContext";
import { OrganismsPage } from "../modules/laboratoryConfiguration/masterDataSimple/OrganismsPage";
import { OrganismPicker } from "./OrganismPicker";
import type { OrganismOption } from "../hooks/useOrganisms";
import { masterDataOptions } from "../services/masterDataOptions";

// Only the HTTP service layer is mocked; the real picker and useOrganisms
// hook run (CLAUDE.md Rule 4.5).
vi.mock("../services/masterDataOptions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/masterDataOptions")>();
  return {
    ...actual,
    masterDataOptions: { ...actual.masterDataOptions, getOrganisms: vi.fn(), createOrganism: vi.fn() }
  };
});

const ASK_SECTION_HEAD = "Ask your Section Head to add this organism";
const NO_SUCH_ORGANISM = "No such organism. Add it in Master Testing Materials first.";

const organisms: OrganismOption[] = [
  { id: 1, scientificName: "Generated isolate A", atccNumber: "8739", commonName: null, description: null },
  { id: 2, scientificName: "Generated isolate B", atccNumber: null, commonName: null, description: null }
];

function mount(element: React.ReactNode, canManage = false) {
  localStorage.setItem("microlims_permissions", JSON.stringify(canManage ? ["MasterData.Manage"] : []));
  render(
    <MemoryRouter>
      <PinnedLightTheme><AuthProvider>{element}</AuthProvider></PinnedLightTheme>
    </MemoryRouter>
  );
}

function renderPicker(props?: Partial<React.ComponentProps<typeof OrganismPicker>>, canManage = false) {
  const onChange = vi.fn();
  mount(<OrganismPicker value={null} onChange={onChange} {...props} />, canManage);
  return { onChange, user: userEvent.setup() };
}

describe("OrganismPicker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(masterDataOptions.getOrganisms).mockResolvedValue(organisms);
  });

  afterEach(() => { cleanup(); localStorage.clear(); });

  it("offers the existing organisms with their ATCC number", async () => {
    const { user } = renderPicker();

    await user.click(screen.getByRole("combobox", { name: "Organism" }));

    expect(await screen.findByRole("option", { name: "Generated isolate A (ATCC: 8739)" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Generated isolate B" })).toBeTruthy();
  });

  it("chooses an existing organism by its id", async () => {
    const { user, onChange } = renderPicker();

    await user.click(screen.getByRole("combobox", { name: "Organism" }));
    await user.click(await screen.findByRole("option", { name: "Generated isolate B" }));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(2);
  });

  it("shows the selected organism and clears it with null", async () => {
    const { user, onChange } = renderPicker({ value: 1 });

    const input = await screen.findByDisplayValue("Generated isolate A (ATCC: 8739)");
    expect(input).toBeTruthy();
    // Emptying the field is how a user clears a single-select picker.
    await user.clear(input);

    expect(onChange).toHaveBeenCalledWith(null);
  });

  it("says so when typed text matches no organism, and offers no add option", async () => {
    const { user } = renderPicker();

    await user.type(screen.getByRole("combobox", { name: "Organism" }), "Zzz unknown");

    expect(await screen.findByText(ASK_SECTION_HEAD)).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Add/ })).toBeNull();
  });

  it("shows master-data navigation guidance to a permission holder", async () => {
    const { user } = renderPicker(undefined, true);
    await user.type(screen.getByRole("combobox", { name: "Organism" }), "Unknown");
    expect(await screen.findByText(NO_SUCH_ORGANISM)).toBeTruthy();
  });

  it("keeps the organism register read-only for an analyst", async () => {
    const user = userEvent.setup();
    mount(<OrganismsPage />);
    await user.click(screen.getByRole("tab", { name: "Species" }));
    await screen.findByText("Generated isolate A");
    expect(screen.queryByRole("button", { name: "Add Organism" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Row actions/ })).toBeNull();
  });

  it("offers add, edit and delete to a permission holder and submits genus", async () => {
    const user = userEvent.setup();
    vi.mocked(masterDataOptions.createOrganism).mockResolvedValue(organisms[0]);
    mount(<OrganismsPage />, true);
    const scientificName = screen.getByRole("textbox", { name: "Scientific Name" });
    await user.type(scientificName, "Generated candidate");
    await user.type(screen.getByRole("textbox", { name: "Genus" }), "Generated genus");
    await user.click(screen.getByRole("button", { name: "Add Organism" }));
    expect(masterDataOptions.createOrganism).toHaveBeenCalledWith("Generated candidate", null, null, null, "Generated genus");

    await user.click(await screen.findByRole("button", { name: "Row actions for 1" }));
    expect(await screen.findByRole("menuitem", { name: "Delete" })).toBeTruthy();
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    expect(await screen.findByDisplayValue("Generated isolate A")).toBeTruthy();
  });

  it("typed text plus Enter creates nothing and chooses nothing", async () => {
    const { user, onChange } = renderPicker();

    await user.type(screen.getByRole("combobox", { name: "Organism" }), "Zzz unknown{Enter}");

    expect(masterDataOptions.createOrganism).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });
});
