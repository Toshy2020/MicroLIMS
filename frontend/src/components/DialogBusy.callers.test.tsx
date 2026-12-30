import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { AuthProvider } from "../contexts/AuthContext";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { ReturnToAnalystDialog } from "./ReturnToAnalystDialog";
import { ChangeReasonDialog } from "./config/ChangeReasonDialog";
import { BenchDialog } from "./bench/BenchDialog";
import { QaApprovalDialog } from "../modules/erp/QaApprovalDialog";
import { ActionDialog } from "../modules/publicApi/AdminControls";
import { DestroyCryovialDialog } from "../modules/laboratoryConfiguration/cryovials/components/DestroyCryovialDialog";
import { ThawVialReasonDialog } from "../modules/laboratoryConfiguration/cryovials/components/ThawVialReasonDialog";
import { TestActionDialog } from "../modules/admin/TestActionDialog";
import { ReasonDialog } from "../modules/laboratoryConfiguration/masterDataSimple/solutionMaster/ReasonDialog";
import { VoidEquipmentDocumentDialog } from "../modules/inventory/equipment/components/VoidEquipmentDocumentDialog";
import { VoidMaterialDocumentDialog } from "../modules/inventory/materials/components/VoidMaterialDocumentDialog";
import { MarkOutOfStockDialog } from "../modules/laboratoryConfiguration/media/dialogs/MarkOutOfStockDialog";
import { RenameMediaProductDialog } from "../modules/laboratoryConfiguration/media/dialogs/RenameMediaProductDialog";
import { UserSectionsDialog } from "../modules/users/dialogs/UserSectionsDialog";
import { UserSessionsDialog } from "../modules/users/dialogs/UserSessionsDialog";
import { BalanceCheckDialog } from "./instruments/BalanceCheckDialog";
import { EquipmentInventoryService } from "../modules/inventory/equipment/services/EquipmentInventoryService";
import { MaterialService } from "../modules/inventory/materials/services/MaterialService";
import { apiClient } from "../services/apiClient";
import { masterDataOptions } from "../services/masterDataOptions";
import {
  getSections,
  getUserMemberships,
  replaceUserMemberships
} from "../services/laboratorySectionService";
import { UserService } from "../modules/users/services/UserService";
import { instrumentService } from "../services/instrumentService";
import type { CryovialItem } from "../modules/laboratoryConfiguration/cryovials/types/cryovialTypes";
import type { EquipmentDocument } from "../modules/inventory/equipment/types/equipmentTypes";
import type { MaterialDocument } from "../modules/inventory/materials/types/materialTypes";
import type { UserRecord } from "../modules/users/services/UserService";
import type { MediaProductOption } from "../services/masterDataOptions";
import type { UserMembership } from "../services/laboratorySectionService";

vi.mock("../modules/inventory/equipment/services/EquipmentInventoryService", () => ({
  EquipmentInventoryService: {
    voidDocument: vi.fn()
  }
}));

vi.mock("../modules/inventory/materials/services/MaterialService", () => ({
  MaterialService: {
    voidDocument: vi.fn()
  }
}));

vi.mock("../services/apiClient", () => ({
  apiClient: {
    post: vi.fn(),
    get: vi.fn()
  }
}));

vi.mock("../services/masterDataOptions", () => ({
  masterDataOptions: {
    renameMediaProduct: vi.fn()
  },
  mediaClassLabel: (value?: string) => value ?? "Media"
}));

vi.mock("../services/laboratorySectionService", () => ({
  getSections: vi.fn(),
  getUserMemberships: vi.fn(),
  replaceUserMemberships: vi.fn()
}));

vi.mock("../modules/users/services/UserService", () => ({
  UserService: {
    getSessions: vi.fn(),
    getTrustedDevices: vi.fn(),
    revokeSessions: vi.fn(),
    revokeTrustedDevice: vi.fn()
  }
}));

vi.mock("../services/instrumentService", () => ({
  instrumentService: {
    getBalanceCheckConfig: vi.fn(),
    listBalanceCheckRecords: vi.fn(),
    recordBalanceCheck: vi.fn()
  }
}));

function seedAuth() {
  const payload = btoa(
    JSON.stringify({
      "http://schemas.microsoft.com/ws/2008/06/identity/claims/role": "SectionHead",
      permission: "Samples.View"
    })
  );
  localStorage.setItem("microlims_token", `h.${payload}.s`);
  localStorage.setItem("microlims_username", "head");
  localStorage.setItem("microlims_full_name", "Head One");
  localStorage.setItem("microlims_sign_in_method", "Local");
}

function renderWithProviders(ui: React.ReactElement) {
  return render(
    <PinnedLightTheme>
      <MemoryRouter>
        <LanguageProvider>
          <AuthProvider>{ui}</AuthProvider>
        </LanguageProvider>
      </MemoryRouter>
    </PinnedLightTheme>
  );
}

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function assertPendingBlocksEscape(
  user: ReturnType<typeof userEvent.setup>,
  onCloseSpy: ReturnType<typeof vi.fn>
) {
  const dialog = screen.getByRole("dialog");
  expect(dialog.getAttribute("aria-busy")).toBeNull();
  expect(dialog.querySelector(".MuiDialogContent-root")?.getAttribute("aria-busy")).toBe("true");
  const closeBtn = within(dialog).getByRole("button", { name: "Close dialog" }) as HTMLButtonElement;
  expect(closeBtn.disabled).toBe(true);
  await user.keyboard("{Escape}");
  expect(onCloseSpy).not.toHaveBeenCalled();
}

const sampleCryovial = {
  id: 10,
  code: "CRY-10",
  organismNameSnapshot: "E. coli",
  vialsRemaining: 3,
  numberOfVialsPrepared: 5
} as unknown as CryovialItem;

const sampleUser = {
  id: 5,
  username: "analyst1",
  fullName: "Analyst One",
  email: "a@example.com",
  role: "Analyst",
  isActive: true
} as unknown as UserRecord;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  seedAuth();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("G62 regulated FloatingDialog callers block Escape during pending writes", () => {
  it("ReturnToAnalystDialog blocks Escape during pending confirm", async () => {
    const user = userEvent.setup();
    const deferred = createDeferred<void>();
    const onCancel = vi.fn();
    renderWithProviders(
      <ReturnToAnalystDialog
        open
        testCode="TAMC"
        testDisplayName="Total Aerobic Count"
        onCancel={onCancel}
        onConfirm={() => deferred.promise}
      />
    );
    await user.click(screen.getByRole("button", { name: /Return/i }));
    await assertPendingBlocksEscape(user, onCancel);
    await act(async () => {
      deferred.resolve();
      await Promise.resolve();
    });
  });

  it("ChangeReasonDialog blocks Escape while saving flag is true", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    renderWithProviders(
      <ChangeReasonDialog
        open
        loading
        onCancel={onCancel}
        onConfirm={vi.fn()}
      />
    );
    await assertPendingBlocksEscape(user, onCancel);
  });

  it("BenchDialog blocks Escape while saving is true", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderWithProviders(
      <BenchDialog open title="Bench entry" onClose={onClose} onSave={vi.fn()} saving dirty={false}>
        <p>Bench body</p>
      </BenchDialog>
    );
    await assertPendingBlocksEscape(user, onClose);
  });

  it("QaApprovalDialog blocks Escape during pending approval", async () => {
    const user = userEvent.setup();
    const deferred = createDeferred<void>();
    const onCancel = vi.fn();
    localStorage.setItem("microlims_username", "qauser");
    renderWithProviders(
      <QaApprovalDialog
        title="QA Release"
        meaning="I release this ERP message."
        ownSignature
        onCancel={onCancel}
        onConfirm={() => deferred.promise}
      />
    );
    await user.type(screen.getByLabelText(/^Password/), "qapass");
    await user.type(screen.getByLabelText(/reason/i), "Verified ERP lot");
    await user.click(screen.getByRole("button", { name: "Sign and release" }));
    await assertPendingBlocksEscape(user, onCancel);
    await act(async () => {
      deferred.resolve();
      await Promise.resolve();
    });
  });

  it("publicApi ActionDialog blocks Escape during pending save", async () => {
    const user = userEvent.setup();
    const deferred = createDeferred<void>();
    const onClose = vi.fn();
    renderWithProviders(
      <ActionDialog title="Revoke API key" onClose={onClose} onSave={() => deferred.promise}>
        <p>Confirm action</p>
      </ActionDialog>
    );
    await user.click(screen.getByRole("button", { name: /Save/i }));
    await assertPendingBlocksEscape(user, onClose);
    await act(async () => {
      deferred.resolve();
      await Promise.resolve();
    });
  });

  it("DestroyCryovialDialog blocks Escape during pending destruction", async () => {
    const user = userEvent.setup();
    const deferred = createDeferred<void>();
    const onCancel = vi.fn();
    vi.mocked(apiClient.get).mockResolvedValue({ data: { data: { CryovialBatchWithdrawn: "I withdraw this cryovial batch from use." } } } as never);
    renderWithProviders(
      <DestroyCryovialDialog open cryovial={sampleCryovial} onCancel={onCancel} onConfirm={() => deferred.promise} />
    );
    await user.type(screen.getByRole("textbox", { name: /Reason for destruction/ }), "Contaminated batch");
    await screen.findByText("I withdraw this cryovial batch from use.");
    await user.type(screen.getByLabelText(/^Password/), "pw-123");
    await user.click(screen.getByRole("button", { name: /Confirm Destruction/i }));
    await assertPendingBlocksEscape(user, onCancel);
    await act(async () => {
      deferred.resolve();
      await Promise.resolve();
    });
  });

  it("ThawVialReasonDialog blocks Escape during pending thaw", async () => {
    const user = userEvent.setup();
    const deferred = createDeferred<void>();
    const onCancel = vi.fn();
    renderWithProviders(
      <ThawVialReasonDialog open cryovial={sampleCryovial} onCancel={onCancel} onConfirm={() => deferred.promise} />
    );
    await user.type(screen.getByRole("textbox"), "Required for routine GPT testing");
    await user.click(screen.getByRole("button", { name: /Thaw/i }));
    await assertPendingBlocksEscape(user, onCancel);
    await act(async () => {
      deferred.resolve();
      await Promise.resolve();
    });
  });

  it("TestActionDialog blocks Escape during pending send", async () => {
    const user = userEvent.setup();
    const deferred = createDeferred<React.ReactNode>();
    const onClose = vi.fn();
    renderWithProviders(
      <TestActionDialog
        open
        title="Test alert"
        description="Send test alert"
        confirmLabel="Send"
        onClose={onClose}
        onSubmit={() => deferred.promise}
      />
    );
    await user.type(screen.getByRole("textbox"), "Testing channel");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await assertPendingBlocksEscape(user, onClose);
    await act(async () => {
      deferred.resolve(null);
      await Promise.resolve();
    });
  });

  it("solutionMaster ReasonDialog blocks Escape while saving", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderWithProviders(
      <ReasonDialog
        open
        title="Edit solution"
        loading
        reason="Updated concentration"
        onReasonChange={vi.fn()}
        onClose={onClose}
        onConfirm={vi.fn()}
      />
    );
    await assertPendingBlocksEscape(user, onClose);
  });

  it("VoidEquipmentDocumentDialog blocks Escape during pending void", async () => {
    const user = userEvent.setup();
    const deferred = createDeferred<EquipmentDocument>();
    vi.mocked(EquipmentInventoryService.voidDocument).mockReturnValue(deferred.promise);
    const onClose = vi.fn();
    renderWithProviders(
      <VoidEquipmentDocumentDialog
        open
        equipmentId={1}
        document={{ id: 2, originalFileName: "cert.pdf" } as EquipmentDocument}
        onClose={onClose}
        onSuccess={vi.fn()}
      />
    );
    await user.type(screen.getByRole("textbox"), "Uploaded wrong file");
    await user.click(screen.getByRole("button", { name: /Void/i }));
    await assertPendingBlocksEscape(user, onClose);
    await act(async () => {
      deferred.resolve({ id: 2, originalFileName: "cert.pdf" } as EquipmentDocument);
      await Promise.resolve();
    });
  });

  it("VoidMaterialDocumentDialog blocks Escape during pending void", async () => {
    const user = userEvent.setup();
    const deferred = createDeferred<void>();
    vi.mocked(MaterialService.voidDocument).mockReturnValue(deferred.promise);
    const onClose = vi.fn();
    renderWithProviders(
      <VoidMaterialDocumentDialog
        open
        materialId={1}
        document={{ id: 2, originalFileName: "coa.pdf" } as MaterialDocument}
        onClose={onClose}
        onSuccess={vi.fn()}
      />
    );
    await user.type(screen.getByRole("textbox"), "Superseded by vendor");
    await user.click(screen.getByRole("button", { name: /Void/i }));
    await assertPendingBlocksEscape(user, onClose);
    await act(async () => {
      deferred.resolve();
      await Promise.resolve();
    });
  });

  it("MarkOutOfStockDialog blocks Escape during pending post", async () => {
    const user = userEvent.setup();
    const deferred = createDeferred<{ data: unknown }>();
    vi.mocked(apiClient.post).mockReturnValue(deferred.promise as never);
    const onClose = vi.fn();
    renderWithProviders(
      <MarkOutOfStockDialog
        open
        lot={{
          id: 9,
          version: 1,
          materialId: 1,
          material: null,
          lotNumber: "TSB-09",
          manufacturerLot: "M1",
          manufacturerName: "Vendor",
          totalWeight: 10,
          totalVolume: "500 mL",
          autoclaveEquipmentId: null,
          autoclaveProgram: "P01",
          loadType: "Media",
          temperature: 121,
          cycleTime: 15,
          cycleNumber: 1,
          ph: 7.2,
          expiryDate: "2027-06-30",
          preparedAt: "2026-12-01T08:00:00Z",
          preparedByUserId: 1,
          status: "Active",
          approvalStatus: "Approved",
          approvedByUserId: 2,
          approvedAt: "2026-12-02T08:00:00Z",
          isReleasedForUse: true
        }}
        onClose={onClose}
        onSuccess={vi.fn()}
      />
    );
    await user.click(screen.getByRole("button", { name: /Mark Out of Stock|Confirm/i }));
    await assertPendingBlocksEscape(user, onClose);
    await act(async () => {
      deferred.resolve({ data: {} });
      await Promise.resolve();
    });
  });

  it("RenameMediaProductDialog blocks Escape during pending rename", async () => {
    const user = userEvent.setup();
    const deferred = createDeferred<MediaProductOption>();
    vi.mocked(masterDataOptions.renameMediaProduct).mockReturnValue(deferred.promise);
    const onClose = vi.fn();
    renderWithProviders(
      <RenameMediaProductDialog
        open
        product={{ id: 3, code: "TSA", name: "Tryptic Soy Agar", version: 1 } as MediaProductOption}
        onClose={onClose}
        onSuccess={vi.fn()}
      />
    );
    await user.click(screen.getByRole("button", { name: /Save/i }));
    await assertPendingBlocksEscape(user, onClose);
    await act(async () => {
      deferred.resolve({ id: 3, code: "TSA", name: "Tryptic Soy Agar" } as MediaProductOption);
      await Promise.resolve();
    });
  });

  it("UserSectionsDialog allows Escape while loading, blocks Escape while saving", async () => {
    const user = userEvent.setup();
    const loadDeferred = createDeferred<never[]>();
    vi.mocked(getSections).mockReturnValue(loadDeferred.promise);
    vi.mocked(getUserMemberships).mockResolvedValue([]);
    const onClose = vi.fn();

    const { rerender } = renderWithProviders(
      <UserSectionsDialog open user={sampleUser} onClose={onClose} onSuccess={vi.fn()} />
    );
    // Loading MUST NOT block Escape!
    expect(screen.getByRole("dialog").getAttribute("aria-busy")).toBeNull();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);

    // Resolve load, then trigger save and confirm Escape IS blocked.
    onClose.mockClear();
    vi.mocked(getSections).mockResolvedValue([]);
    const saveDeferred = createDeferred<UserMembership[]>();
    vi.mocked(replaceUserMemberships).mockReturnValue(saveDeferred.promise);
    rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <LanguageProvider>
            <AuthProvider>
              <UserSectionsDialog open user={{ ...sampleUser, id: 6 }} onClose={onClose} onSuccess={vi.fn()} />
            </AuthProvider>
          </LanguageProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );
    const reasonField = await screen.findByLabelText(/Reason/i);
    await user.type(reasonField, "Reassignment");
    await user.click(screen.getByRole("button", { name: /Save/i }));
    await assertPendingBlocksEscape(user, onClose);
    await act(async () => {
      saveDeferred.resolve([]);
      await Promise.resolve();
    });
  });

  it("UserSessionsDialog allows Escape while loading, blocks Escape while revoking", async () => {
    const user = userEvent.setup();
    const loadDeferred = createDeferred<never[]>();
    vi.mocked(UserService.getSessions).mockReturnValue(loadDeferred.promise);
    vi.mocked(UserService.getTrustedDevices).mockResolvedValue([]);
    const onClose = vi.fn();

    const { rerender } = renderWithProviders(
      <UserSessionsDialog open user={sampleUser} onClose={onClose} onRevoked={vi.fn()} />
    );
    expect(screen.getByRole("dialog").getAttribute("aria-busy")).toBeNull();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);

    onClose.mockClear();
    vi.mocked(UserService.getSessions).mockResolvedValue([
      {
        id: 1,
        createdAt: "2026-12-01T10:00:00Z",
        lastUsedAt: "2026-12-01T10:05:00Z",
        expiresAt: "2026-12-02T10:00:00Z",
        createdIp: "127.0.0.1",
        userAgent: "Browser",
        mfaVerified: true
      } as never
    ]);
    const revokeDeferred = createDeferred<{ revokedCount: number }>();
    vi.mocked(UserService.revokeSessions).mockReturnValue(revokeDeferred.promise as never);

    rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <LanguageProvider>
            <AuthProvider>
              <UserSessionsDialog open user={{ ...sampleUser, id: 8 }} onClose={onClose} onRevoked={vi.fn()} />
            </AuthProvider>
          </LanguageProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );

    const reasonInput = await screen.findByLabelText(/Reason/i);
    await user.type(reasonInput, "Lost laptop");
    await user.click(screen.getByRole("button", { name: /Revoke/i }));
    await assertPendingBlocksEscape(user, onClose);
    await act(async () => {
      revokeDeferred.resolve({ revokedCount: 1 });
      await Promise.resolve();
    });
  });

  it("BalanceCheckDialog allows Escape while loading config", async () => {
    const user = userEvent.setup();
    const loadDeferred = createDeferred<never>();
    vi.mocked(instrumentService.getBalanceCheckConfig).mockReturnValue(loadDeferred.promise);
    vi.mocked(instrumentService.listBalanceCheckRecords).mockResolvedValue([]);
    const onClose = vi.fn();

    renderWithProviders(
      <BalanceCheckDialog open equipmentId={4} equipmentCode="BAL-04" onClose={onClose} onPassed={vi.fn()} />
    );
    expect(screen.getByRole("dialog").getAttribute("aria-busy")).toBeNull();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
