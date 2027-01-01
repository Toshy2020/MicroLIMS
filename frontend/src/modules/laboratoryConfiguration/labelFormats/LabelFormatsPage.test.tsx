import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider } from "@mui/material/styles";
import { MemoryRouter } from "react-router-dom";
import axios, { AxiosHeaders } from "axios";
import { toast } from "sonner";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { i18n } from "../../../i18n";
import { lightTheme } from "../../../theme";
import { labelService, type LabelFormat } from "../../../services/labelService";
import { AuditSearchService } from "../../auditSearch/services/AuditSearchService";
import { LabelFormatsPage } from "./LabelFormatsPage";

vi.mock("../../auditSearch/services/AuditSearchService", () => ({
  AuditSearchService: { getForEntity: vi.fn(async () => []) }
}));

vi.mock("../../../services/labelService", () => ({
  labelService: {
    getStatus: vi.fn(),
    print: vi.fn(),
    getFormats: vi.fn(),
    updateFormat: vi.fn(),
    resolveScan: vi.fn()
  }
}));

const sampleFormats: LabelFormat[] = [
  { id: 1, version: 4, entityType: "Sample", widthMm: 50, heightMm: 25, layout: "Standard", defaultCopies: 1 },
  { id: 2, version: 2, entityType: "MediaLot", widthMm: 50, heightMm: 25, layout: "Standard", defaultCopies: 2 },
  { id: 3, version: 1, entityType: "SolutionPreparation", widthMm: 60, heightMm: 30, layout: "Standard", defaultCopies: 1 },
  { id: 4, version: 3, entityType: "Cryovial", widthMm: 25, heightMm: 12, layout: "Small", defaultCopies: 4 },
  { id: 5, version: 1, entityType: "MaterialStockLot", widthMm: 50, heightMm: 25, layout: "Standard", defaultCopies: 1 },
  { id: 6, version: 5, entityType: "EquipmentAsset", widthMm: 40, heightMm: 20, layout: "Small", defaultCopies: 1 }
];

function makeAxiosError(status: number, message: string, errors: unknown = null) {
  const headers = new AxiosHeaders();
  return new axios.AxiosError(
    `Request failed with status code ${status}`,
    axios.AxiosError.ERR_BAD_REQUEST,
    undefined,
    undefined,
    {
      status,
      statusText: "Error",
      headers,
      config: { headers },
      data: { success: false, message, data: null, errors }
    }
  );
}

function renderPage() {
  localStorage.setItem("microlims_token", "h.e30=.s");
  localStorage.setItem("microlims_user_id", "1");
  localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.LABELS_CONFIGURE, PERMISSIONS.AUDIT_VIEW]));
  return render(
    <ThemeProvider theme={lightTheme}>
      <AuthProvider>
        <MemoryRouter>
          <LabelFormatsPage />
        </MemoryRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}

beforeEach(() => {
  localStorage.clear();
  vi.mocked(labelService.getFormats).mockResolvedValue(sampleFormats);
  vi.mocked(labelService.updateFormat).mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("LabelFormatsPage", () => {
  it("lists six formats and saves an edited width with its version via the row menu", async () => {
    const user = userEvent.setup();
    const toastSuccess = vi.spyOn(toast, "success");
    const updatedFormats: LabelFormat[] = [
      { ...sampleFormats[0], version: 5, widthMm: 60 },
      ...sampleFormats.slice(1)
    ];
    vi.mocked(labelService.getFormats)
      .mockResolvedValueOnce(sampleFormats)
      .mockResolvedValueOnce(updatedFormats);

    renderPage();

    expect(await screen.findByText("Sample")).toBeDefined();
    expect(screen.getByText("Media lot")).toBeDefined();
    expect(screen.getByText("Solution preparation")).toBeDefined();
    expect(screen.getByText("Cryovial")).toBeDefined();
    expect(screen.getByText("Material stock lot")).toBeDefined();
    expect(screen.getByText("Equipment")).toBeDefined();
    expect(screen.getByText("60 mm")).toBeDefined();

    await user.click(screen.getByRole("button", { name: "Row actions for Sample" }));
    expect(await screen.findByRole("menuitem", { name: "History" })).toBeDefined();
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));

    const widthInput = await screen.findByLabelText(/Width/i);
    await user.clear(widthInput);
    await user.type(widthInput, "60");

    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(labelService.updateFormat).toHaveBeenCalledWith(1, 4, {
        widthMm: 60,
        heightMm: 25,
        layout: "Standard",
        defaultCopies: 1
      });
    });

    await waitFor(() => {
      expect(labelService.getFormats).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(toastSuccess).toHaveBeenCalled();
  });

  it("shows the conflict banner on 409 and reloads the latest version keeping typed values", async () => {
    const user = userEvent.setup();
    const freshFormats: LabelFormat[] = [
      { ...sampleFormats[0], version: 5, heightMm: 30 },
      ...sampleFormats.slice(1)
    ];
    vi.mocked(labelService.getFormats)
      .mockResolvedValueOnce(sampleFormats)
      .mockResolvedValueOnce(freshFormats);
    vi.mocked(labelService.updateFormat)
      .mockRejectedValueOnce(makeAxiosError(409, "This record was changed by someone else."))
      .mockResolvedValueOnce(undefined);

    renderPage();

    await screen.findByText("Sample");
    await user.click(screen.getByRole("button", { name: "Row actions for Sample" }));
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));

    const widthInput = await screen.findByLabelText(/Width/i);
    await user.clear(widthInput);
    await user.type(widthInput, "55");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Someone else changed this format while you were editing it.")).toBeDefined();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);

    await user.click(screen.getByRole("button", { name: "Reload latest" }));

    await waitFor(() => {
      expect((screen.getByLabelText(/Height/i) as HTMLInputElement).value).toBe("30");
    });
    expect((screen.getByLabelText(/Width/i) as HTMLInputElement).value).toBe("55");

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(labelService.updateFormat).toHaveBeenLastCalledWith(1, 5, {
        widthMm: 55,
        heightMm: 30,
        layout: "Standard",
        defaultCopies: 1
      });
    });
  });

  it("says inside the window when the reload fails, then shows the other person's value beside the typed one", async () => {
    const user = userEvent.setup();
    vi.mocked(labelService.getFormats)
      .mockResolvedValueOnce(sampleFormats)
      .mockRejectedValueOnce(makeAxiosError(500, "Label service is unavailable."))
      .mockResolvedValueOnce([{ ...sampleFormats[0], version: 5, widthMm: 45 }, ...sampleFormats.slice(1)]);
    vi.mocked(labelService.updateFormat).mockRejectedValueOnce(makeAxiosError(409, "Conflict"));
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Row actions for Sample" }));
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog");
    await user.clear(within(dialog).getByLabelText(/Width/i));
    await user.type(within(dialog).getByLabelText(/Width/i), "55");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await user.click(await within(dialog).findByRole("button", { name: "Reload latest" }));
    expect(await within(dialog).findByText("Label service is unavailable.")).toBeDefined();
    await user.click(within(dialog).getByRole("button", { name: "Reload latest" }));
    expect(await within(dialog).findByText("Saved by someone else: 45")).toBeDefined();
    expect((within(dialog).getByLabelText(/Width/i) as HTMLInputElement).value).toBe("55");
  });

  it("cannot be closed while a reload runs, and keeps what is typed meanwhile", async () => {
    const user = userEvent.setup();
    let answer!: (value: LabelFormat[]) => void;
    vi.mocked(labelService.getFormats)
      .mockResolvedValueOnce(sampleFormats)
      .mockImplementationOnce(() => new Promise<LabelFormat[]>((resolve) => { answer = resolve; }));
    vi.mocked(labelService.updateFormat).mockRejectedValueOnce(makeAxiosError(409, "Conflict"));
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Row actions for Sample" }));
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog");
    const width = within(dialog).getByLabelText(/Width/i) as HTMLInputElement;
    await user.clear(width);
    await user.type(width, "55");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await user.click(await within(dialog).findByRole("button", { name: "Reload latest" }));

    expect((within(dialog).getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);
    await user.type(width, "5");
    answer([{ ...sampleFormats[0], version: 5, heightMm: 30 }, ...sampleFormats.slice(1)]);
    await waitFor(() => expect((within(dialog).getByLabelText(/Height/i) as HTMLInputElement).value).toBe("30"));
    expect(width.value).toBe("555");
    expect((within(dialog).getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("opens the history of the chosen format", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Row actions for Sample" }));
    await user.click(screen.getByRole("menuitem", { name: "History" }));
    await screen.findByRole("dialog");
    expect(AuditSearchService.getForEntity).toHaveBeenCalledWith("LabelFormat", 1);
  });

  it("shows field errors for out-of-range sizes returned by the server", async () => {
    const user = userEvent.setup();
    vi.mocked(labelService.updateFormat).mockRejectedValueOnce(
      makeAxiosError(400, "Validation failed.", {
        widthMm: "Width must be between 10 and 150 mm.",
        heightMm: "Height must be between 10 and 150 mm."
      })
    );

    renderPage();

    await screen.findByText("Sample");
    await user.click(screen.getByRole("button", { name: "Row actions for Sample" }));
    await user.click(screen.getByRole("menuitem", { name: "Edit" }));

    const widthInput = await screen.findByLabelText(/Width/i);
    await user.clear(widthInput);
    await user.type(widthInput, "999");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Width must be between 10 and 150 mm.")).toBeDefined();
    expect(screen.getByText("Height must be between 10 and 150 mm.")).toBeDefined();
    expect(widthInput.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByLabelText(/Height/i).getAttribute("aria-invalid")).toBe("true");
  });

  it("shows the empty state when no formats exist", async () => {
    vi.mocked(labelService.getFormats).mockResolvedValueOnce([]);

    renderPage();

    expect(await screen.findByText("No label formats configured")).toBeDefined();
  });

  it("shows the load error and retries", async () => {
    const user = userEvent.setup();
    vi.mocked(labelService.getFormats)
      .mockRejectedValueOnce(makeAxiosError(500, "Label service is unavailable."))
      .mockResolvedValueOnce(sampleFormats);

    renderPage();

    expect(await screen.findByText("Label service is unavailable.")).toBeDefined();
    expect(screen.queryByText("No label formats configured")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("Sample")).toBeDefined();
    expect(labelService.getFormats).toHaveBeenCalledTimes(2);
  });

  it("shows the heading and column headers in Arabic when Arabic is active", async () => {
    await i18n.changeLanguage("ar");
    await i18n.loadNamespaces(["labConfig"]);
    try {
      renderPage();
      expect(await screen.findByText("نوع الملصق")).toBeTruthy();
      expect(screen.getByText("تنسيقات الملصقات")).toBeTruthy();
    } finally {
      await i18n.changeLanguage("en");
    }
  });
});
