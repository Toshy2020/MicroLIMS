import { AxiosError, AxiosHeaders } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { i18n } from "../../../i18n";
import { PERMISSIONS } from "../../../routes/routes";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { ChromatographyColumnsPage, chromatographyTypeLabel } from "./ChromatographyColumnsPage";
import {
  ChromatographyColumnService,
  type ChromatographyColumnDto
} from "./services/ChromatographyColumnService";
import { EquipmentConfigurationService } from "./services/EquipmentConfigurationService";
import { AuditSearchService } from "../../auditSearch/services/AuditSearchService";
import { getMySections } from "../../../services/laboratorySectionService";

vi.mock("../../auditSearch/services/AuditSearchService", () => ({
  AuditSearchService: { getForEntity: vi.fn(async () => []) }
}));

vi.mock("./services/ChromatographyColumnService", () => ({
  ChromatographyColumnService: {
    getAll: vi.fn(),
    getById: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    deactivate: vi.fn()
  }
}));
vi.mock("./services/EquipmentConfigurationService", () => ({
  EquipmentConfigurationService: {
    getEquipmentList: vi.fn(async (type?: string) =>
      type === "Hplc"
        ? [{ id: 1, code: "HPLC-01", name: "Shimadzu LC", type: "Hplc", sectionId: 5 }]
        : type === "Gc"
          ? [{ id: 2, code: "GC-01", name: "Agilent GC", type: "Gc", sectionId: 5 }]
          : [])
  }
}));
vi.mock("../../../hooks/useLaboratorySections", () => ({
  useLaboratorySections: () => ({
    sections: [
      { sectionId: 5, sectionCode: "FP", sectionName: "Physicochemical Lab", departmentId: 1, departmentCode: "QC", departmentName: "QC" }
    ],
    sectionName: (id: number) => (id === 5 ? "Physicochemical Lab" : "")
  })
}));
vi.mock("../../../services/laboratorySectionService", () => ({
  getMySections: vi.fn()
}));

function makeColumn(over: Partial<ChromatographyColumnDto> = {}): ChromatographyColumnDto {
  return {
    id: 10,
    version: 3,
    code: "COL-C18-01",
    name: "Hypersil BDS C18",
    serialNumber: "SN-100",
    uspDesignation: "L1",
    sectionId: 5,
    isActive: true,
    createdByUserId: 1,
    createdAt: "2026-01-01T00:00:00Z",
    lastModifiedByUserId: 1,
    lastModifiedAt: "2026-01-01T00:00:00Z",
    compatibleEquipment: [],
    ...over
  };
}

function makeAxiosError(status: number, message: string): AxiosError {
  const headers = new AxiosHeaders();
  return new AxiosError("Request failed", "ERR_BAD_REQUEST", undefined, undefined, {
    status,
    statusText: "Error",
    headers,
    config: { headers },
    data: { message }
  });
}

function seedPermissions(perms: string[] = [PERMISSIONS.EQUIPMENT_MANAGE, PERMISSIONS.AUDIT_VIEW]) {
  localStorage.setItem("microlims_token", "h.e30=.s");
  localStorage.setItem("microlims_user_id", "1");
  localStorage.setItem("microlims_permissions", JSON.stringify(perms));
}

function renderPage() {
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter>
          <ChromatographyColumnsPage />
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  seedPermissions();
  vi.mocked(ChromatographyColumnService.getAll).mockResolvedValue([]);
  vi.mocked(getMySections).mockResolvedValue([
    { sectionId: 5, sectionCode: "FP", sectionName: "Physicochemical Lab", departmentId: 1, departmentCode: "QC", departmentName: "QC" }
  ]);
});

afterEach(async () => {
  cleanup();
  localStorage.clear();
  await i18n.changeLanguage("en");
});

describe("ChromatographyColumnsPage", () => {
  it("labels HPLC and GC instrument types", () => {
    expect(chromatographyTypeLabel("Gc")).toBe("GC");
    expect(chromatographyTypeLabel("Hplc")).toBe("HPLC");
    expect(chromatographyTypeLabel(undefined)).toBe("");
  });

  it("offers both HPLC and GC instruments as compatible equipment", async () => {
    const user = userEvent.setup();
    renderPage();

    const add = await screen.findAllByRole("button", { name: /add column/i });
    await user.click(add[0]);

    expect(EquipmentConfigurationService.getEquipmentList).toHaveBeenCalledWith("Hplc", expect.any(AbortSignal));
    expect(EquipmentConfigurationService.getEquipmentList).toHaveBeenCalledWith("Gc", expect.any(AbortSignal));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("checkbox", { name: /active/i })).toBeNull();
    await user.click(within(dialog).getByRole("combobox", { name: /compatible instruments/i }));

    const listbox = await screen.findByRole("listbox");
    expect(within(listbox).getByText("[GC] GC-01 - Agilent GC")).toBeTruthy();
    expect(within(listbox).getByText("[HPLC] HPLC-01 - Shimadzu LC")).toBeTruthy();
  });

  it("defaults to Active tab, switches to Inactive, and shows History and Deactivate in the row menu", async () => {
    const user = userEvent.setup();
    vi.mocked(ChromatographyColumnService.getAll).mockResolvedValue([
      makeColumn({ id: 10, code: "COL-ACT-01", isActive: true }),
      makeColumn({ id: 11, code: "COL-OLD-02", name: "Old C8", isActive: false })
    ]);
    vi.mocked(ChromatographyColumnService.deactivate).mockResolvedValue(
      makeColumn({ id: 10, code: "COL-ACT-01", isActive: false })
    );

    renderPage();

    expect(await screen.findByText("COL-ACT-01")).toBeTruthy();
    expect(screen.queryByText("COL-OLD-02")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Row actions for COL-ACT-01" }));
    expect(await screen.findByRole("menuitem", { name: "History" })).toBeTruthy();
    await user.click(screen.getByRole("menuitem", { name: "Deactivate" }));

    const confirm = await screen.findByRole("alertdialog");
    await user.click(within(confirm).getByRole("button", { name: "Deactivate" }));

    await waitFor(() => {
      expect(ChromatographyColumnService.deactivate).toHaveBeenCalledWith(10, 3);
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    await user.click(screen.getByRole("button", { name: /inactive/i }));
    expect(await screen.findByText("COL-OLD-02")).toBeTruthy();
  });

  it("handles 409 conflict on edit, keeps typed fields on Reload latest, and saves with the new version", async () => {
    const user = userEvent.setup();
    const initial = makeColumn({ id: 10, version: 3, code: "COL-C18-01", name: "Hypersil BDS C18", serialNumber: "SN-100" });
    const fresh = makeColumn({ id: 10, version: 4, code: "COL-C18-01", name: "Hypersil BDS C18", serialNumber: "SN-200" });

    vi.mocked(ChromatographyColumnService.getAll).mockResolvedValue([initial]);
    vi.mocked(ChromatographyColumnService.getById).mockResolvedValue(fresh);
    vi.mocked(ChromatographyColumnService.update)
      .mockRejectedValueOnce(makeAxiosError(409, "Conflict"))
      .mockResolvedValueOnce({ ...fresh, version: 5, name: "Hypersil Revised" });

    renderPage();

    await user.click(await screen.findByRole("button", { name: "COL-C18-01" }));
    const dialog = await screen.findByRole("dialog");

    const nameInput = within(dialog).getByLabelText(/column name/i);
    await user.clear(nameInput);
    await user.type(nameInput, "Hypersil Revised");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(await within(dialog).findByText("Someone else changed this column while you were editing it.")).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);

    await user.click(within(dialog).getByRole("button", { name: "Reload latest" }));

    await waitFor(() => {
      expect((within(dialog).getByLabelText(/serial number/i) as HTMLInputElement).value).toBe("SN-200");
    });
    expect((within(dialog).getByLabelText(/column name/i) as HTMLInputElement).value).toBe("Hypersil Revised");

    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(ChromatographyColumnService.update).toHaveBeenLastCalledWith(
        10,
        expect.objectContaining({ name: "Hypersil Revised", serialNumber: "SN-200" }),
        4
      );
    });
  });

  it("keeps the instruments someone else linked, and shows their value where both changed the same field", async () => {
    const user = userEvent.setup();
    const link = (id: number, code: string) => ({ id, code, name: code, type: "Hplc", sectionId: 5 });
    const initial = makeColumn({ compatibleEquipment: [link(1, "HPLC-01")] });
    const fresh = makeColumn({ version: 4, name: "Changed by a colleague", compatibleEquipment: [link(1, "HPLC-01"), link(2, "GC-01")] });
    vi.mocked(ChromatographyColumnService.getAll).mockResolvedValue([initial]);
    vi.mocked(ChromatographyColumnService.getById).mockResolvedValue(fresh);
    vi.mocked(ChromatographyColumnService.update)
      .mockRejectedValueOnce(makeAxiosError(409, "Conflict"))
      .mockResolvedValueOnce(fresh);

    renderPage();
    await user.click(await screen.findByRole("button", { name: "COL-C18-01" }));
    const dialog = await screen.findByRole("dialog");
    await user.clear(within(dialog).getByLabelText(/column name/i));
    await user.type(within(dialog).getByLabelText(/column name/i), "Mine");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await user.click(await within(dialog).findByRole("button", { name: "Reload latest" }));

    expect(await within(dialog).findByText("Saved by someone else: Changed by a colleague")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(ChromatographyColumnService.update).toHaveBeenLastCalledWith(
        10,
        expect.objectContaining({ name: "Mine", compatibleEquipmentIds: [1, 2] }),
        4
      );
    });
  });

  it.each([
    ["Deactivate", true],
    ["Reactivate", false]
  ])("%s refused as stale closes the question and loads the list again", async (action, isActive) => {
    const user = userEvent.setup();
    vi.mocked(ChromatographyColumnService.getAll).mockResolvedValue([makeColumn({ isActive })]);
    vi.mocked(ChromatographyColumnService.deactivate).mockRejectedValueOnce(makeAxiosError(409, "Conflict"));
    vi.mocked(ChromatographyColumnService.update).mockRejectedValueOnce(makeAxiosError(409, "Conflict"));
    renderPage();
    await user.click(await screen.findByRole("button", { name: /^All/ }));
    await user.click(await screen.findByRole("button", { name: "Row actions for COL-C18-01" }));
    await user.click(screen.getByRole("menuitem", { name: action }));
    const question = await screen.findByRole(isActive ? "alertdialog" : "dialog");
    await user.click(within(question).getByRole("button", { name: action }));

    await waitFor(() => expect(ChromatographyColumnService.getAll).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole(isActive ? "alertdialog" : "dialog")).toBeNull());
  });

  it("reactivates with the whole record and its version, then puts focus on the selected tab", async () => {
    const user = userEvent.setup();
    const inactive = makeColumn({
      isActive: false,
      compatibleEquipment: [{ id: 1, code: "HPLC-01", name: "Shimadzu LC", type: "Hplc", sectionId: 5 }]
    });
    vi.mocked(ChromatographyColumnService.getAll)
      .mockResolvedValueOnce([inactive])
      .mockResolvedValue([{ ...inactive, version: 4, isActive: true }]);
    vi.mocked(ChromatographyColumnService.update).mockResolvedValue({ ...inactive, version: 4, isActive: true });
    renderPage();
    await user.click(await screen.findByRole("button", { name: /^Inactive/ }));
    await user.click(await screen.findByRole("button", { name: "Row actions for COL-C18-01" }));
    await user.click(screen.getByRole("menuitem", { name: "Reactivate" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Reactivate" }));

    await waitFor(() => {
      expect(ChromatographyColumnService.update).toHaveBeenCalledWith(
        10,
        {
          code: "COL-C18-01",
          name: "Hypersil BDS C18",
          serialNumber: "SN-100",
          uspDesignation: "L1",
          isActive: true,
          sectionId: 5,
          compatibleEquipmentIds: [1]
        },
        3
      );
    });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Inactive/ })));
    expect(screen.queryByText("COL-C18-01")).toBeNull();
  });

  it("offers the first column on an empty register, and filters by laboratory when there are two", async () => {
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText("Register your first chromatography column.")).toBeTruthy();
    cleanup();

    vi.mocked(getMySections).mockResolvedValue([
      { sectionId: 5, sectionCode: "FP", sectionName: "Physicochemical Lab", departmentId: 1, departmentCode: "QC", departmentName: "QC" },
      { sectionId: 6, sectionCode: "RD", sectionName: "Research Lab", departmentId: 1, departmentCode: "QC", departmentName: "QC" }
    ]);
    vi.mocked(ChromatographyColumnService.getAll).mockResolvedValue([
      makeColumn({ code: "COL-FP" }),
      makeColumn({ id: 11, code: "COL-RD", sectionId: 6 })
    ]);
    renderPage();
    await screen.findByText("COL-FP");
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: /Research Lab/ }));
    expect(await screen.findByText("COL-RD")).toBeTruthy();
    expect(screen.queryByText("COL-FP")).toBeNull();
  });

  it("opens the history of the chosen column", async () => {
    const user = userEvent.setup();
    vi.mocked(ChromatographyColumnService.getAll).mockResolvedValue([makeColumn()]);
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Row actions for COL-C18-01" }));
    await user.click(screen.getByRole("menuitem", { name: "History" }));
    const dialog = await screen.findByRole("dialog");
    expect(AuditSearchService.getForEntity).toHaveBeenCalledWith("ChromatographyColumn", 10);
    expect(within(dialog).getAllByText(/COL-C18-01/).length).toBeGreaterThan(0);
  });

  it("shows failed load alert without showing the empty register state", async () => {
    vi.mocked(ChromatographyColumnService.getAll).mockRejectedValueOnce(makeAxiosError(500, "Columns service down"));

    renderPage();

    expect(await screen.findByText("Columns service down")).toBeTruthy();
    expect(screen.queryByText(/No chromatography columns found/i)).toBeNull();
  });

  it("renders headings and actions in Arabic when Arabic is active", async () => {
    await i18n.changeLanguage("ar");
    await i18n.loadNamespaces(["common", "masterData"]);

    renderPage();

    expect(await screen.findByRole("heading", { name: "أعمدة الكروماتوغرافيا" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "إضافة عمود" }).length).toBeGreaterThan(0);
  });
});
