import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AuthProvider } from "../../../../contexts/AuthContext";
import { startNewLabsSession } from "../../../../hooks/myLabsCache";
import { getSignatureMeanings, type SignatureMeaningCatalogue } from "../../../../services/signatureMeaningService";
import { RecordCalibrationDialog } from "./RecordCalibrationDialog";
import { EquipmentPlanService } from "../services/EquipmentPlanService";
import { EquipmentInventoryService } from "../services/EquipmentInventoryService";
import type { EquipmentDocument } from "../types/equipmentTypes";
import { changeDateField } from "../../../../components/DateField.testUtils";

vi.mock("../../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn()
}));

vi.mock("../services/EquipmentPlanService", () => ({
  EquipmentPlanService: {
    recordCalibration: vi.fn()
  }
}));

vi.mock("../services/EquipmentInventoryService", () => ({
  EquipmentInventoryService: {
    getDocuments: vi.fn()
  }
}));

const mockDoc: EquipmentDocument = {
  id: 101,
  equipmentInventoryId: 1,
  documentType: "CalibrationCertificate",
  originalFileName: "cert_2026.pdf",
  fileExtension: ".pdf",
  contentType: "application/pdf",
  fileSizeBytes: 1024,
  contentSha256: "hash123",
  uploadedByUserId: 1,
  uploadedByName: "Alice",
  uploadedAt: "2026-04-14T10:00:00Z",
  status: "Current",
  supersededByDocumentId: null,
  supersededAt: null,
  supersededByUserId: null,
  supersessionReason: null,
  voidedAt: null,
  voidedByUserId: null,
  voidReason: null
};

function seedAuth() {
  const b64 = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, "");
  localStorage.setItem("microlims_token", `${b64({ alg: "none" })}.${b64({ role: "Analyst", permission: [] })}.x`);
  localStorage.setItem("microlims_user_id", "31");
  localStorage.setItem("microlims_full_name", "Alice");
  localStorage.setItem("microlims_username", "alice");
}

beforeEach(() => {
  localStorage.clear();
  seedAuth();
  startNewLabsSession();
  vi.mocked(getSignatureMeanings).mockResolvedValue({
    CalibrationRecorded: "Calibration recorded"
  } as SignatureMeaningCatalogue);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

const renderWithAuth = (ui: React.ReactElement) => render(<AuthProvider>{ui}</AuthProvider>);

describe("RecordCalibrationDialog", () => {
  it("Continue to sign is disabled until required fields are filled", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentInventoryService.getDocuments).mockResolvedValue([mockDoc]);

    renderWithAuth(
      <RecordCalibrationDialog
        open={true}
        equipmentId={1}
        equipmentCode="EQ-001"
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(EquipmentInventoryService.getDocuments).toHaveBeenCalledWith(1, expect.any(AbortSignal));
    });

    const continueBtn = screen.getByRole("button", { name: /Continue to sign/i }) as HTMLButtonElement;
    expect(continueBtn.disabled).toBe(true);

    // Select certificate
    const certSelect = screen.getByRole("combobox", { name: /Calibration Certificate/i });
    await user.click(certSelect);
    const docOption = await screen.findByRole("option", { name: /cert_2026\.pdf/i });
    await user.click(docOption);

    // Still disabled without date
    expect(continueBtn.disabled).toBe(true);

    // Enter Calibration Date
    changeDateField(/Calibrated on/i, "2026-04-14");

    // Enabled now that certificate and date are provided
    expect(continueBtn.disabled).toBe(false);
  });

  it("signing calls the API with the password", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentInventoryService.getDocuments).mockResolvedValue([mockDoc]);
    vi.mocked(EquipmentPlanService.recordCalibration).mockResolvedValue({
      id: 50,
      equipmentInventoryId: 1,
      taskType: "Calibration",
      year: 2026,
      sequence: 1,
      isUnplanned: false,
      createdByRevisionId: 1,
      retiredByRevisionId: null,
      originalDueDate: "2026-04-10",
      dueDate: "2026-04-14",
      completedOn: "2026-04-14",
      calibrationDocumentId: 101,
      maintenanceLogEntryId: null,
      intervalSnapshot: "Every 6 months",
      version: 2
    });

    const onSuccess = vi.fn();
    const onClose = vi.fn();
    renderWithAuth(
      <RecordCalibrationDialog
        open={true}
        equipmentId={1}
        equipmentCode="EQ-001"
        onClose={onClose}
        onSuccess={onSuccess}
      />
    );

    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: /Calibration Certificate/i })).toBeTruthy();
    });

    // Select certificate
    const certSelect = screen.getByRole("combobox", { name: /Calibration Certificate/i });
    await user.click(certSelect);
    const docOption = await screen.findByRole("option", { name: /cert_2026\.pdf/i });
    await user.click(docOption);

    // Enter Calibration Date
    changeDateField(/Calibrated on/i, "2026-04-14");

    // Click Continue to sign
    const continueBtn = screen.getByRole("button", { name: /Continue to sign/i });
    await user.click(continueBtn);

    // SignatureDialog is shown
    const dialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Record calibration$/ });
    expect(dialog.textContent).toContain("Calibration recorded");
    expect(dialog.textContent).toContain("EQ-001");
    expect(dialog.textContent).toContain("14 Apr 2026");
    expect(dialog.textContent).toContain("cert_2026.pdf");
    expect(dialog.textContent).not.toContain("I confirm the calibration of EQ-001");

    // Fill password in SignatureDialog
    const passwordInput = screen.getByLabelText(/^Password/i);
    await user.type(passwordInput, "ValidPassword123!");

    const signBtn = screen.getByRole("button", { name: "Sign and record" });
    await user.click(signBtn);

    await waitFor(() => {
      expect(EquipmentPlanService.recordCalibration).toHaveBeenCalledWith(1, {
        certificateDocumentId: 101,
        calibratedOn: "2026-04-14",
        certificateNextDue: null,
        password: "ValidPassword123!"
      });
      expect(onSuccess).toHaveBeenCalled();
      expect(onClose).toHaveBeenCalled();
    });
  });

  it("includes next due date in meaning statement when provided", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentInventoryService.getDocuments).mockResolvedValue([mockDoc]);

    renderWithAuth(
      <RecordCalibrationDialog
        open={true}
        equipmentId={1}
        equipmentCode="EQ-001"
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: /Calibration Certificate/i })).toBeTruthy();
    });

    const certSelect = screen.getByRole("combobox", { name: /Calibration Certificate/i });
    await user.click(certSelect);
    const docOption = await screen.findByRole("option", { name: /cert_2026\.pdf/i });
    await user.click(docOption);

    changeDateField(/Calibrated on/i, "2026-04-14");

    changeDateField(/Next due on the certificate/i, "2027-04-14");

    const continueBtn = screen.getByRole("button", { name: /Continue to sign/i });
    await user.click(continueBtn);

    const dialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Record calibration$/ });
    expect(dialog.textContent).toContain("Calibration recorded");
    expect(dialog.textContent).toContain("EQ-001");
    expect(dialog.textContent).toContain("14 Apr 2026");
    expect(dialog.textContent).toContain("cert_2026.pdf");
    expect(dialog.textContent).toContain("14 Apr 2027");
    expect(dialog.textContent).not.toContain("I confirm the calibration of EQ-001");
  });

  async function chooseCertificate(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("combobox", { name: /Calibration Certificate/i }));
    await user.click(await screen.findByRole("option", { name: /cert_2026\.pdf/i }));
  }

  it("requires the certificate's next due date when there is a due date and no interval to work one out", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentInventoryService.getDocuments).mockResolvedValue([mockDoc]);
    renderWithAuth(<RecordCalibrationDialog open equipmentId={1} dueDate="2026-05-01" onClose={vi.fn()} onSuccess={vi.fn()} />);
    await chooseCertificate(user);
    changeDateField(/Calibrated on/i, "2026-04-14");
    const next = screen.getByRole("button", { name: /Continue to sign/i }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    expect(screen.getByText("Required: this instrument has a due date and no calibration interval.")).toBeTruthy();
    expect(screen.queryByText(/\(optional\)/)).toBeNull();
    changeDateField(/Next due on the certificate/i, "2027-04-14");
    expect(next.disabled).toBe(false);
  });

  it("leaves a future calibration date to the server and shows its refusal with the input kept", async () => {
    const user = userEvent.setup();
    vi.mocked(EquipmentInventoryService.getDocuments).mockResolvedValue([mockDoc]);
    vi.mocked(EquipmentPlanService.recordCalibration).mockRejectedValue({
      response: { status: 400, data: { message: "Calibration date cannot be in the future." } }
    });
    renderWithAuth(<RecordCalibrationDialog open equipmentId={1} onClose={vi.fn()} onSuccess={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole("combobox", { name: /Calibration Certificate/i })).toBeTruthy());
    await chooseCertificate(user);
    changeDateField(/Calibrated on/i, "2099-01-01");
    await user.click(screen.getByRole("button", { name: /Continue to sign/i }));
    const dialog = await screen.findByRole("dialog", { name: /^Electronic signature/ });
    await waitFor(() => expect(dialog.textContent).toContain("Calibration recorded"));
    await user.type(screen.getByLabelText(/^Password/i), "ValidPassword123!");
    await user.click(screen.getByRole("button", { name: "Sign and record" }));
    expect(await screen.findByText("Calibration date cannot be in the future.")).toBeTruthy();
    expect(dialog.textContent).toContain("01 Jan 2099");
  });
});
