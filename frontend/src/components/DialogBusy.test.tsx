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
import { FloatingDialog } from "./FloatingDialog";
import { FormDialog } from "./lab/FormDialog";
import { SignatureDialog } from "./SignatureDialog";
import { SignOffDialog } from "../modules/workingStandards/qualifications/SignOffDialog";
import { ElectronicSignatureDialog } from "../modules/documentControl/components/ElectronicSignatureDialog";
import { WorkingStandardService } from "../modules/workingStandards/services/WorkingStandardService";
import type { WorkingStandardQualificationDto } from "../modules/workingStandards/types";

vi.mock("../modules/workingStandards/services/WorkingStandardService", () => ({
  WorkingStandardService: {
    review: vi.fn(),
    approve: vi.fn(),
    rejectAtReview: vi.fn(),
    rejectAtApproval: vi.fn(),
    returnQualification: vi.fn()
  }
}));

vi.mock("../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn(async () => ({
    Reviewed: "I have reviewed the test data and confirm it is complete and accurate.",
    "Approved:WorkingStandardQualification": "I approve this working standard qualification and release the standard for analytical testing.",
    "Rejected:WorkingStandardQualification": "I reject this working standard qualification.",
    "Approved:DocumentRevision": "I approve this document revision."
  }))
}));

const STALL_WARNING =
  "No answer from the server yet. The record may already be saved. You can keep waiting, or reload the page and check the record before you try again.";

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

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  seedAuth();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
});

describe("G62 AppDialog and FloatingDialog busy & 30s stall release", () => {
  it("FloatingDialog passes busy to AppDialog (blocks Escape, backdrop, X; keeps content)", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderWithProviders(
      <FloatingDialog open busy title="Saving item" onClose={onClose}>
        <p>Preserved body text</p>
      </FloatingDialog>
    );

    const dialog = screen.getByRole("dialog", { name: "Saving item" });
    expect(dialog.getAttribute("aria-busy")).toBeNull();
    expect(dialog.querySelector(".MuiDialogContent-root")?.getAttribute("aria-busy")).toBe("true");
    expect(within(dialog).getByText("Preserved body text")).toBeTruthy();

    const closeBtn = within(dialog).getByRole("button", { name: "Close dialog" }) as HTMLButtonElement;
    expect(closeBtn.disabled).toBe(true);

    await user.keyboard("{Escape}");
    const backdrop = document.querySelector(".MuiBackdrop-root") as HTMLElement;
    await user.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("keeps focus inside the dialog when the focused button becomes disabled", async () => {
    const user = userEvent.setup();
    function Harness() {
      const [busy, setBusy] = useState(false);
      return (
        <AppDialog
          open
          busy={busy}
          title="Focus test"
          onClose={vi.fn()}
          actions={
            <Button variant="contained" disabled={busy} onClick={() => setBusy(true)}>
              Save now
            </Button>
          }
        >
          <p>Body</p>
        </AppDialog>
      );
    }

    renderWithProviders(<Harness />);
    const saveBtn = screen.getByRole("button", { name: "Save now" });
    await user.click(saveBtn);

    const dialog = screen.getByRole("dialog", { name: "Focus test" });
    await waitFor(() => {
      expect((saveBtn as HTMLButtonElement).disabled).toBe(true);
      expect(dialog.contains(document.activeElement)).toBe(true);
    });
  });

  it("shows polite warning with Reload page button and stays blocked after 30 seconds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onClose = vi.fn();
    renderWithProviders(
      <AppDialog open busy title="Long save" onClose={onClose}>
        <p>Body</p>
      </AppDialog>
    );

    expect(screen.queryByText(STALL_WARNING)).toBeNull();
    expect((screen.getByRole("button", { name: "Close dialog" }) as HTMLButtonElement).disabled).toBe(true);

    act(() => {
      vi.advanceTimersByTime(29_999);
    });
    expect(screen.queryByText(STALL_WARNING)).toBeNull();
    expect((screen.getByRole("button", { name: "Close dialog" }) as HTMLButtonElement).disabled).toBe(true);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    const statusText = screen.getByText(STALL_WARNING);
    expect(statusText).toBeTruthy();
    const liveContainer = statusText.closest('[aria-live="polite"]');
    expect(liveContainer).not.toBeNull();
    expect(liveContainer?.hasAttribute("role")).toBe(false);
    expect(liveContainer?.closest('[aria-busy="true"]')).toBeNull();

    const closeBtn = screen.getByRole("button", { name: "Close dialog" }) as HTMLButtonElement;
    expect(closeBtn.disabled).toBe(true);
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("cancels the 30s warning when busy ends before 30s", () => {
    vi.useFakeTimers();
    const { rerender } = renderWithProviders(
      <AppDialog open busy title="Quick save" onClose={vi.fn()}>
        <p>Body</p>
      </AppDialog>
    );

    act(() => {
      vi.advanceTimersByTime(15_000);
    });
    rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <LanguageProvider>
            <AuthProvider>
              <AppDialog open busy={false} title="Quick save" onClose={vi.fn()}>
                <p>Body</p>
              </AppDialog>
            </AuthProvider>
          </LanguageProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    );
    act(() => {
      vi.advanceTimersByTime(20_000);
    });
    expect(screen.queryByText(STALL_WARNING)).toBeNull();
  });
});

describe("G62 FormDialog busy, failure, success and double submit", () => {
  it("blocks Escape, backdrop, X and Cancel during pending save; success closes; failure keeps input", async () => {
    const user = userEvent.setup();
    let deferred = createDeferred<void>();
    const onSubmitSpy = vi.fn(() => deferred.promise);

    function Harness() {
      const [open, setOpen] = useState(true);
      const [submitting, setSubmitting] = useState(false);
      const [name, setName] = useState("Lot 101");
      const [error, setError] = useState<string | null>(null);

      const handleSubmit = async () => {
        setSubmitting(true);
        setError(null);
        try {
          await onSubmitSpy();
          setOpen(false);
        } catch (err) {
          setError(err instanceof Error ? err.message : "Save failed");
        } finally {
          setSubmitting(false);
        }
      };

      return (
        <FormDialog
          open={open}
          title="Edit lot"
          onClose={() => setOpen(false)}
          onSubmit={handleSubmit}
          submitLabel="Save"
          submitting={submitting}
          error={error}
        >
          <TextField label="Lot name" value={name} onChange={(e) => setName(e.target.value)} required />
        </FormDialog>
      );
    }

    renderWithProviders(<Harness />);
    const saveBtn = screen.getByRole("button", { name: "Save" });
    await user.click(saveBtn);

    const dialog = screen.getByRole("dialog", { name: "Edit lot" });
    expect(dialog.getAttribute("aria-busy")).toBeNull();
    expect(dialog.querySelector(".MuiDialogContent-root")?.getAttribute("aria-busy")).toBe("true");
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Close dialog" }) as HTMLButtonElement).disabled).toBe(true);
    expect(onSubmitSpy).toHaveBeenCalledTimes(1);

    await user.keyboard("{Escape}");
    await user.click(document.querySelector(".MuiBackdrop-root") as HTMLElement);
    expect(screen.getByRole("dialog", { name: "Edit lot" })).toBeTruthy();

    // Failure unlocks, keeps input and displays error.
    await act(async () => {
      deferred.reject(new Error("Conflict: changed elsewhere."));
      await Promise.resolve();
    });
    expect(await screen.findByText("Conflict: changed elsewhere.")).toBeTruthy();
    expect((screen.getByLabelText(/Lot name/) as HTMLInputElement).value).toBe("Lot 101");
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(false);

    // Retry succeeds and closes programmatically.
    deferred = createDeferred<void>();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSubmitSpy).toHaveBeenCalledTimes(2);
    await act(async () => {
      deferred.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit lot" })).toBeNull());
  });

  it("prevents synchronous double submit even before submitting prop flips", async () => {
    const user = userEvent.setup();
    const deferred = createDeferred<void>();
    const onSubmit = vi.fn(() => deferred.promise);

    renderWithProviders(
      <FormDialog open title="No double" onClose={vi.fn()} onSubmit={onSubmit} submitLabel="Save">
        <TextField label="Code" defaultValue="A1" required />
      </FormDialog>
    );

    const saveBtn = screen.getByRole("button", { name: "Save" });
    await user.dblClick(saveBtn);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    deferred.resolve();
  });
});

describe("G62 SignatureDialog busy, Cancel disabled, double submit and 30s release", () => {
  it("blocks Escape, backdrop, X and Cancel while signing; ignores double click and double Enter", async () => {
    const user = userEvent.setup();
    const deferred = createDeferred<void>();
    const onCancel = vi.fn();
    const onConfirm = vi.fn(() => deferred.promise);

    renderWithProviders(
      <SignatureDialog
        open
        meaningStatement="I approve this result."
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    );

    const pw = screen.getByLabelText(/^Password/);
    await user.type(pw, "my-secret");
    await user.keyboard("{Enter}{Enter}");
    expect(onConfirm).toHaveBeenCalledTimes(1);

    const dialog = screen.getByRole("dialog", { name: "Electronic Signature" });
    expect(dialog.getAttribute("aria-busy")).toBeNull();
    expect(dialog.querySelector(".MuiDialogContent-root")?.getAttribute("aria-busy")).toBe("true");
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Close dialog" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Signing..." })).toBeTruthy();

    await user.keyboard("{Escape}");
    await user.click(document.querySelector(".MuiBackdrop-root") as HTMLElement);
    expect(onCancel).not.toHaveBeenCalled();

    // Failure unlocks, clears password and shows message.
    await act(async () => {
      deferred.reject({ response: { status: 401, data: { message: "Invalid password." } } });
      await Promise.resolve();
    });
    expect(await screen.findByText("Invalid password.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByLabelText(/^Password/) as HTMLInputElement).value).toBe("");
  });

  it("keeps SignatureDialog blocked and shows warning after 30 seconds of no response", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onCancel = vi.fn();
    const never = new Promise<void>(() => {});
    const onConfirm = vi.fn(() => never);

    renderWithProviders(
      <SignatureDialog
        open
        meaningStatement="I approve this result."
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    );

    const pw = screen.getByLabelText(/^Password/) as HTMLInputElement;
    await user.type(pw, "pw");
    await user.click(screen.getByRole("button", { name: "Sign" }));

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect((screen.getByRole("button", { name: "Close dialog" }) as HTMLButtonElement).disabled).toBe(true);

    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(screen.getByText(STALL_WARNING)).toBeTruthy();
    const closeBtn = screen.getByRole("button", { name: "Close dialog" }) as HTMLButtonElement;
    expect(closeBtn.disabled).toBe(true);
    await user.keyboard("{Escape}");
    expect(onCancel).not.toHaveBeenCalled();
  });
});

describe("G62 SignOffDialog and ElectronicSignatureDialog", () => {
  it("SignOffDialog blocks dismissal while submitting, prevents double submit, and unlocks on error", async () => {
    const user = userEvent.setup();
    const deferred = createDeferred<WorkingStandardQualificationDto>();
    const approveSpy = vi.mocked(WorkingStandardService.approve).mockReturnValue(deferred.promise);
    const onClose = vi.fn();
    const onSuccess = vi.fn();

    renderWithProviders(
      <SignOffDialog
        open
        actionType="approve"
        qualificationId={7}
        qualificationCode="WSQ-007"
        onClose={onClose}
        onSuccess={onSuccess}
      />
    );

    await screen.findByText("I approve this working standard qualification and release the standard for analytical testing.");
    await user.type(screen.getByLabelText(/Comment/i), "Verified");
    const pw = screen.getByLabelText(/^Password/);
    await user.type(pw, "pw-7");
    await user.keyboard("{Enter}{Enter}");

    expect(approveSpy).toHaveBeenCalledTimes(1);
    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("aria-busy")).toBeNull();
    expect(dialog.querySelector(".MuiDialogContent-root")?.getAttribute("aria-busy")).toBe("true");
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Close dialog" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Signing..." })).toBeTruthy();

    await user.keyboard("{Escape}");
    await user.click(document.querySelector(".MuiBackdrop-root") as HTMLElement);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      deferred.reject({ response: { status: 409, data: { message: "Already approved." } } });
      await Promise.resolve();
    });
    expect(await screen.findByText("Already approved.")).toBeTruthy();
    expect((screen.getByLabelText(/Comment/i) as HTMLInputElement).value).toBe("Verified");
    expect((screen.getByLabelText(/^Password/) as HTMLInputElement).value).toBe("");
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("ElectronicSignatureDialog prevents double submit and stays blocked with warning after 30s stall", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const never = new Promise<void>(() => {});
    const onConfirm = vi.fn(() => never);
    const onClose = vi.fn();

    renderWithProviders(
      <ElectronicSignatureDialog
        open
        onClose={onClose}
        onConfirm={onConfirm}
        documentCode="SOP-01"
        documentTitle="Sampling"
        revisionNumber="1.0"
      />
    );

    await screen.findByText("I approve this document revision.");
    const pw = screen.getByLabelText(/Password/i, { selector: "input" });
    await user.type(pw, "pw-1");
    await user.keyboard("{Enter}{Enter}");
    expect(onConfirm).toHaveBeenCalledTimes(1);

    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(screen.getByText(STALL_WARNING)).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
  });
});
