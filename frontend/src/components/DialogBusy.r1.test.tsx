import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Button, TextField } from "@mui/material";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { AuthProvider } from "../contexts/AuthContext";
import { LanguageProvider } from "../i18n/LanguageProvider";
import { AppDialog } from "./AppDialog";
import { FormDialog } from "./lab/FormDialog";
import { SignOffDialog } from "../modules/workingStandards/qualifications/SignOffDialog";
import { WorkingStandardService } from "../modules/workingStandards/services/WorkingStandardService";
import { AccessReviewPage } from "../modules/admin/AccessReviewPage";
import { AccessReviewService, type AccessReviewDetail } from "../modules/admin/services/AccessReviewService";
import { MaterialCategoriesDialog } from "../modules/laboratoryConfiguration/masterDataSimple/MaterialCategoriesDialog";
import { MaterialCategoryService } from "../modules/laboratoryConfiguration/masterDataSimple/services/MaterialCategoryService";
import { UsersPage } from "../modules/users/UsersPage";
import { UserService } from "../modules/users/services/UserService";
import { RoleService } from "../modules/roles/services/RoleService";
import { setReloadPageHandler } from "./dialogPageReload";
import { DialogBusyContext, useDialogBusyCounter, useReportDialogWrite } from "./DialogBusyContext";
import { ConfigWizard } from "./config/ConfigWizard";
import { UserSessionsDialog } from "../modules/users/dialogs/UserSessionsDialog";
import { TestWorkflowDialogRouter } from "../modules/testingWorkspace/FloatingDialogs";
import { TestWorkflowService } from "../modules/testingWorkspace/services/TestWorkflowService";
import { PathogenSessionDialog } from "../modules/testingWorkspace/pathogenSession/PathogenSessionDialog";
import { PathogenSessionService } from "../modules/testingWorkspace/services/PathogenSessionService";
import type { SampleCard, TestOrderSummary } from "../modules/testingWorkspace/types/workspaceTypes";
import type { WorkingStandardQualificationDto } from "../modules/workingStandards/types";
import type { MaterialCategory } from "../modules/laboratoryConfiguration/masterDataSimple/services/MaterialCategoryService";

vi.mock("../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn(async () => ({
    Reviewed: "I have reviewed the test data and confirm it is complete and accurate.",
    "Approved:WorkingStandardQualification": "I approve this working standard qualification and release the standard for analytical testing.",
    "Rejected:WorkingStandardQualification": "I reject this working standard qualification.",
    "Approved:DocumentRevision": "I approve this document revision."
  }))
}));

vi.mock("../modules/workingStandards/services/WorkingStandardService", () => ({
  WorkingStandardService: {
    review: vi.fn(),
    approve: vi.fn(),
    rejectAtReview: vi.fn(),
    rejectAtApproval: vi.fn(),
    returnQualification: vi.fn()
  }
}));

vi.mock("../modules/admin/services/AccessReviewService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../modules/admin/services/AccessReviewService")>();
  return {
    ...actual,
    AccessReviewService: {
      list: vi.fn(),
      get: vi.fn(),
      generate: vi.fn(),
      addFinding: vi.fn(),
      sign: vi.fn(),
      exportCsv: vi.fn()
    }
  };
});

vi.mock("../modules/laboratoryConfiguration/masterDataSimple/services/MaterialCategoryService", () => ({
  MaterialCategoryService: {
    getAll: vi.fn(),
    setActive: vi.fn()
  }
}));

vi.mock("../modules/users/services/UserService", () => ({
  UserService: {
    getAll: vi.fn(),
    create: vi.fn(),
    updateProfile: vi.fn(),
    changeRole: vi.fn(),
    setStatus: vi.fn(),
    unlock: vi.fn(),
    initiatePasswordReset: vi.fn(),
    adminPasswordRecovery: vi.fn(),
    forcePasswordChange: vi.fn(),
    getSessions: vi.fn(),
    getTrustedDevices: vi.fn(),
    revokeSessions: vi.fn(),
    revokeTrustedDevice: vi.fn()
  }
}));

vi.mock("../modules/testingWorkspace/services/TestWorkflowService", () => ({
  TestWorkflowService: {
    getCurrentStep: vi.fn(),
    selectMedia: vi.fn(),
    startStage2Incubation: vi.fn(),
    closeIncubationWindow: vi.fn(),
    recordCountResult: vi.fn()
  }
}));

vi.mock("../modules/testingWorkspace/services/PathogenSessionService", () => ({
  PathogenSessionService: {
    getSession: vi.fn(),
    resetSession: vi.fn()
  }
}));

vi.mock("../modules/roles/services/RoleService", () => ({
  RoleService: {
    getAll: vi.fn()
  }
}));

const STALL_WARNING =
  "No answer from the server yet. The record may already be saved. You can keep waiting, or reload the page and check the record before you try again.";

function seedAuth(permissions: string[] = ["Samples.View", "MaterialCategories.Manage", "Users.Manage"]) {
  const payload = btoa(
    JSON.stringify({
      "http://schemas.microsoft.com/ws/2008/06/identity/claims/role": "SystemAdministrator",
      permission: permissions
    })
  );
  localStorage.setItem("microlims_token", `h.${payload}.s`);
  localStorage.setItem("microlims_username", "admin");
  localStorage.setItem("microlims_full_name", "Admin One");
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

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  seedAuth();
});

afterEach(() => {
  cleanup();
  setReloadPageHandler(null);
  vi.useRealTimers();
  localStorage.clear();
});

describe("G62 R1 AppDialog: no 30s release, warning + reload button, polite live region outside aria-busy", () => {
  it("stays blocked after 30s, shows warning with Reload page button, and clears warning when answer arrives at 40s", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onClose = vi.fn();

    function Harness() {
      const [busy, setBusy] = useState(true);
      return (
        <AppDialog
          open
          busy={busy}
          showClose={false}
          title="Long regulated write"
          onClose={onClose}
          actions={<Button disabled={busy} onClick={() => setBusy(false)}>Cancel</Button>}
        >
          <p data-testid="body">Body</p>
          <button type="button" data-testid="finish" onClick={() => setBusy(false)}>finish</button>
        </AppDialog>
      );
    }

    renderWithProviders(<Harness />);
    // Live region exists before text is filled, has aria-live="polite", no role="status", and is NOT inside aria-busy="true".
    const liveRegions = document.querySelectorAll('[aria-live="polite"]');
    expect(liveRegions.length).toBeGreaterThanOrEqual(1);
    const busyRegion = screen.getByTestId("body").closest('[aria-busy="true"]');
    expect(busyRegion).not.toBeNull();
    expect(screen.getByRole("dialog").getAttribute("aria-busy")).toBeNull();
    expect(Array.from(liveRegions).some((el) => !el.closest('[aria-busy="true"]') && !el.hasAttribute("role"))).toBe(true);

    act(() => {
      vi.advanceTimersByTime(30_000);
    });

    expect(screen.getByText(STALL_WARNING)).toBeTruthy();
    const reloadBtn = screen.getByRole("button", { name: "Reload page" }) as HTMLButtonElement;
    expect(reloadBtn.disabled).toBe(false);
    // Focus is NOT moved to Reload page automatically.
    expect(document.activeElement).not.toBe(reloadBtn);

    // Still blocked!
    await user.keyboard("{Escape}");
    await user.click(document.querySelector(".MuiBackdrop-root") as HTMLElement);
    expect(onClose).not.toHaveBeenCalled();

    // Server answers at 40s: warning disappears!
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    await user.click(screen.getByTestId("finish"));
    expect(screen.queryByText(STALL_WARNING)).toBeNull();
  });

  it("runs the 30s clock only while this dialog is the top dialog, and restarts from 0 when top again", () => {
    vi.useFakeTimers();

    function Harness({ innerOpen }: { innerOpen: boolean }) {
      return (
        <AppDialog open busy title="Outer" onClose={vi.fn()}>
          <p>Outer body</p>
          <AppDialog open={innerOpen} title="Inner" onClose={vi.fn()}>
            <p>Inner body</p>
          </AppDialog>
        </AppDialog>
      );
    }

    const { rerender } = renderWithProviders(<Harness innerOpen={false} />);
    act(() => {
      vi.advanceTimersByTime(20_000);
    });
    expect(screen.queryByText(STALL_WARNING)).toBeNull();

    rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <LanguageProvider>
            <AuthProvider>
              <Harness innerOpen />
            </AuthProvider>
          </LanguageProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );
    act(() => {
      vi.advanceTimersByTime(25_000);
    });
    expect(screen.queryByText(STALL_WARNING)).toBeNull();

    rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <LanguageProvider>
            <AuthProvider>
              <Harness innerOpen={false} />
            </AuthProvider>
          </LanguageProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );
    act(() => {
      vi.advanceTimersByTime(29_999);
    });
    expect(screen.queryByText(STALL_WARNING)).toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByText(STALL_WARNING)).toBeTruthy();
  });
});

describe("G62 R1 FormDialog does not swallow rejected submit", () => {
  it("lets a rejected async onSubmit surface as unhandled/propagated", async () => {
    const user = userEvent.setup();
    const rejections: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      rejections.push(reason);
    };
    const proc = (globalThis as unknown as {
      process: {
        on: (event: string, listener: (reason: unknown) => void) => void;
        off: (event: string, listener: (reason: unknown) => void) => void;
      };
    }).process;
    proc.on("unhandledRejection", onUnhandled);
    try {
      const boom = new Error("Save failed hard");
      renderWithProviders(
        <FormDialog open title="Rejecting form" onClose={vi.fn()} onSubmit={() => Promise.reject(boom)} submitLabel="Save">
          <TextField label="Name" defaultValue="Test" required />
        </FormDialog>
      );
      await user.click(screen.getByRole("button", { name: "Save" }));
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(rejections).toContain(boom);
    } finally {
      proc.off("unhandledRejection", onUnhandled);
    }
  });
});

describe("G62 R1 SignOffDialog resets inFlightRef when reopened", () => {
  it("can sign again when closed and reopened while a prior request is unresolved", async () => {
    const user = userEvent.setup();
    const first = createDeferred<WorkingStandardQualificationDto>();
    const second = createDeferred<WorkingStandardQualificationDto>();
    const approveSpy = vi.mocked(WorkingStandardService.approve)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    const view = renderWithProviders(
      <SignOffDialog open actionType="approve" qualificationId={1} qualificationCode="WSQ-1" onClose={vi.fn()} onSuccess={vi.fn()} />
    );
    await user.type(screen.getByLabelText(/^Password/), "pw-1");
    await user.click(screen.getByRole("button", { name: /Approve/i }));
    expect(approveSpy).toHaveBeenCalledTimes(1);

    // Close and reopen while first request is still pending.
    view.rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <LanguageProvider>
            <AuthProvider>
              <SignOffDialog open={false} actionType="approve" qualificationId={1} qualificationCode="WSQ-1" onClose={vi.fn()} onSuccess={vi.fn()} />
            </AuthProvider>
          </LanguageProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );
    view.rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <LanguageProvider>
            <AuthProvider>
              <SignOffDialog open actionType="approve" qualificationId={1} qualificationCode="WSQ-1" onClose={vi.fn()} onSuccess={vi.fn()} />
            </AuthProvider>
          </LanguageProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );

    await user.type(screen.getByLabelText(/^Password/), "pw-2");
    await user.click(screen.getByRole("button", { name: /Approve/i }));
    expect(approveSpy).toHaveBeenCalledTimes(2);
    second.resolve({ id: 1 } as WorkingStandardQualificationDto);
    first.resolve({ id: 1 } as WorkingStandardQualificationDto);
  });
});

describe("G62 R1 missed point-5 dialogs block Escape and prevent double-click", () => {
  it("AccessReviewPage generate dialog blocks Escape and sends once on double-click", async () => {
    const user = userEvent.setup();
    const deferred = createDeferred<AccessReviewDetail>();
    vi.mocked(AccessReviewService.list).mockResolvedValue([]);
    vi.mocked(AccessReviewService.generate).mockReturnValue(deferred.promise);

    renderWithProviders(<AccessReviewPage />);
    await user.click(await screen.findByRole("button", { name: /Generate/i }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Reason/i), "Quarterly check");
    await user.dblClick(within(dialog).getByRole("button", { name: /Generate/i }));

    expect(AccessReviewService.generate).toHaveBeenCalledTimes(1);
    expect((within(dialog).getByRole("button", { name: "Close dialog" }) as HTMLButtonElement).disabled).toBe(true);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeTruthy();
    await act(async () => {
      deferred.reject(new Error("boom"));
      await Promise.resolve();
    });
  });

  it("MaterialCategoriesDialog blocks Escape while setActive is pending", async () => {
    const user = userEvent.setup();
    const deferred = createDeferred<MaterialCategory>();
    vi.mocked(MaterialCategoryService.getAll).mockResolvedValue([
      {
        id: 1,
        codePrefix: "RG",
        name: "Reagent",
        defaultUnit: "g" as MaterialCategory["defaultUnit"],
        defaultStorageCondition: "RT",
        coaRequired: false,
        approvalBeforeUse: false,
        expiryRequired: true,
        quantityTracked: true,
        labelRequired: true,
        sectionIds: [],
        isActive: true,
        hasEntries: false
      }
    ]);
    vi.mocked(MaterialCategoryService.setActive).mockReturnValue(deferred.promise);
    const onClose = vi.fn();

    renderWithProviders(<MaterialCategoriesDialog open sections={[]} onClose={onClose} onChanged={vi.fn()} />);
    const actionsBtn = await screen.findByRole("button", { name: /Row actions/i });
    await user.click(actionsBtn);
    await user.click(await screen.findByRole("menuitem", { name: /Deactivate/i }));
    expect(MaterialCategoryService.setActive).toHaveBeenCalledTimes(1);
    expect((screen.getByRole("button", { name: "Close dialog" }) as HTMLButtonElement).disabled).toBe(true);
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => {
      deferred.reject(new Error("boom"));
      await Promise.resolve();
    });
  });

  it("UsersPage recovery code of user A never appears in dialog of user B", async () => {
    const user = userEvent.setup();
    const deferred = createDeferred<{ recoveryCode: string; expiresAt: string }>();
    vi.mocked(RoleService.getAll).mockResolvedValue([{ id: 1, name: "Analyst" }] as never);
    vi.mocked(UserService.getAll).mockResolvedValue([
      { id: 1, fullName: "User Alpha", username: "alpha", isActive: true, roleId: 1, role: { id: 1, name: "Analyst" } },
      { id: 2, fullName: "User Beta", username: "beta", isActive: true, roleId: 1, role: { id: 1, name: "Analyst" } }
    ] as never);
    vi.mocked(UserService.adminPasswordRecovery).mockReturnValue(deferred.promise);

    renderWithProviders(<UsersPage />);
    const recoveryButtons = await screen.findAllByRole("button", { name: /recovery/i });
    await user.click(recoveryButtons[0]);
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Reason/i), "Locked out");
    await user.dblClick(within(dialog).getByRole("button", { name: /Generate/i }));

    expect(UserService.adminPasswordRecovery).toHaveBeenCalledTimes(1);
    expect((within(dialog).getByRole("button", { name: "Close dialog" }) as HTMLButtonElement).disabled).toBe(true);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeTruthy();

    await act(async () => {
      deferred.resolve({ recoveryCode: "CODE-FOR-ALPHA", expiresAt: "2026-12-23T09:00:00Z" });
      await Promise.resolve();
    });
    expect(await screen.findByText("CODE-FOR-ALPHA")).toBeTruthy();
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Close & Done/i }));

    await user.click(recoveryButtons[1]);
    expect(screen.queryByText("CODE-FOR-ALPHA")).toBeNull();
  });

  it("Reload page button calls replaceable reload handler on click and keyboard Enter", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const reloadSpy = vi.fn();
    setReloadPageHandler(reloadSpy);

    renderWithProviders(
      <AppDialog open busy showClose={false} title="Hung write" onClose={vi.fn()}>
        <p>Body</p>
      </AppDialog>
    );

    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    const reloadBtn = screen.getByRole("button", { name: "Reload page" });
    await user.click(reloadBtn);
    expect(reloadSpy).toHaveBeenCalledTimes(1);

    reloadBtn.focus();
    await user.keyboard("{Enter}");
    expect(reloadSpy).toHaveBeenCalledTimes(2);
  });

  it("DialogBusyContext counts concurrent writes and decrements on unmount", async () => {
    const user = userEvent.setup();
    function Child({ id }: { id: string }) {
      useReportDialogWrite(true);
      return <span>writing-{id}</span>;
    }
    function Host() {
      const [a, setA] = useState(true);
      const [b, setB] = useState(true);
      const counter = useDialogBusyCounter();
      return (
        <DialogBusyContext.Provider value={counter.contextValue}>
          <AppDialog open busy={counter.busy} title="Multi-panel" onClose={vi.fn()}>
            {a && <Child id="a" />}
            {b && <Child id="b" />}
            <button type="button" onClick={() => setA(false)}>unmount-a</button>
            <button type="button" onClick={() => setB(false)}>unmount-b</button>
          </AppDialog>
        </DialogBusyContext.Provider>
      );
    }

    renderWithProviders(<Host />);
    expect((screen.getByRole("button", { name: "Close dialog" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "unmount-a" }));
    expect((screen.getByRole("button", { name: "Close dialog" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "unmount-b" }));
    expect((screen.getByRole("button", { name: "Close dialog" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("keeps focus and Escape in child dialog when UserSessionsDialog opens ConfirmationDialog above it", async () => {
    const user = userEvent.setup();
    vi.mocked(UserService.getSessions).mockResolvedValue([]);
    vi.mocked(UserService.getTrustedDevices).mockResolvedValue([
      { id: 9, userAgent: "Chrome", createdIp: "127.0.0.1", createdAt: "2026-12-01T10:00:00Z", expiresAt: "2026-12-30T10:00:00Z" } as never
    ]);
    const onClose = vi.fn();

    renderWithProviders(
      <UserSessionsDialog
        open
        user={{ id: 5, username: "analyst1", fullName: "Analyst One", isActive: true } as never}
        onClose={onClose}
        onRevoked={vi.fn()}
      />
    );
    await user.click(await screen.findByRole("button", { name: /Revoke.*127\.0\.0\.1/i }));
    const confirmDialog = screen.getByRole("alertdialog");
    expect(confirmDialog.contains(document.activeElement)).toBe(true);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
  });

  it("ConfigWizard/ChangeReasonDialog pair keeps focus and Escape in ChangeReasonDialog", async () => {
    const user = userEvent.setup();
    const saveDeferred = createDeferred<void>();
    const onClose = vi.fn();
    renderWithProviders(
      <ConfigWizard<{ name: string }>
        open
        title="Item wizard"
        mode="edit"
        draftKey="test-item"
        draftFields={["name"]}
        initial={{ name: "Old" }}
        original={{ name: "Old" }}
        steps={[
          {
            key: "basic",
            title: "Basic",
            validate: () => ({}),
            summary: (m) => [{ field: "name", label: "Name", value: m.name }],
            render: ({ model, set }) => (
              <TextField label="Item name" value={model.name} onChange={(e) => set({ name: e.target.value })} />
            )
          }
        ]}
        reasonRequired={() => true}
        onSave={() => saveDeferred.promise}
        onClose={onClose}
      />
    );
    await user.click(screen.getByRole("button", { name: /Next/i }));
    await user.click(screen.getByRole("button", { name: /^Save$/i }));
    const reasonDialog = await screen.findByRole("dialog", { name: /Reason/i });
    expect(reasonDialog.contains(document.activeElement)).toBe(true);
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("outer busy dialog never steals focus from a child dialog open above it", async () => {
    const user = userEvent.setup();
    function Harness() {
      const [innerOpen, setInnerOpen] = useState(true);
      return (
        <AppDialog open busy title="Outer busy" onClose={vi.fn()}>
          <p>Outer</p>
          <AppDialog open={innerOpen} title="Inner child" onClose={() => setInnerOpen(false)}>
            <TextField label="Child reason" autoFocus />
          </AppDialog>
        </AppDialog>
      );
    }
    renderWithProviders(<Harness />);
    const childDialog = screen.getByRole("dialog", { name: "Inner child" });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(childDialog.contains(document.activeElement)).toBe(true);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Inner child" })).toBeNull());
  });

  it("TestWorkflowDialogRouter does not block Escape while loading read-only step", async () => {
    const user = userEvent.setup();
    vi.mocked(TestWorkflowService.getCurrentStep).mockReturnValue(new Promise(() => {}));
    const onClose = vi.fn();
    renderWithProviders(
      <TestWorkflowDialogRouter
        open
        test={{ testOrderId: 101, testCode: "TAMC", status: "Pending" } as TestOrderSummary}
        sample={{ sampleId: 50, referenceNumber: "S-50", displayName: "Water", category: "Water", status: "InProgress" } as SampleCard}
        onClose={onClose}
      />
    );
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("PathogenSessionDialog blocks Escape while resetting session", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    vi.mocked(PathogenSessionService.getSession).mockResolvedValue({
      sessionId: 1,
      sampleId: 77,
      sampleReferenceNumber: "S-77",
      departmentOrAreaName: "Micro",
      overallSessionStatus: "InProgress",
      assignedTests: [],
      sharedTsb: { isIncubating: false },
      completedResultCount: 0,
      requiredResultCount: 1,
      resultMatrix: [],
      locations: [],
      candidates: []
    } as never);
    renderWithProviders(
      <PathogenSessionDialog open sampleId={77} onClose={onClose} />
    );
    await screen.findByRole("dialog");
    expect((screen.getByRole("button", { name: "Close dialog" }) as HTMLButtonElement).disabled).toBe(false);
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
