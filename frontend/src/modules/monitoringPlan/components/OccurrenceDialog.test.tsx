import { AxiosError, AxiosHeaders } from "axios";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material";
import { lightTheme } from "../../../theme";
import { startNewLabsSession } from "../../../hooks/myLabsCache";
import { getSignatureMeanings, type SignatureMeaningCatalogue } from "../../../services/signatureMeaningService";
import { OccurrenceDialog } from "./OccurrenceDialog";
import { MonitoringPlanService } from "../services/MonitoringPlanService";
import type { OccurrenceDetail } from "../types";
import { dateFieldValue } from "../../../components/DateField.testUtils";

vi.mock("../../../contexts/AuthContext", () => ({
  useHasPermission: () => true,
  useAuth: () => ({ fullName: "Head One", username: "head", role: "SectionHead" })
}));
vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn()
}));
vi.mock("../services/MonitoringPlanService", () => ({
  MonitoringPlanService: { getDetail: vi.fn(), skip: vi.fn(), changeWindow: vi.fn() }
}));

const detail: OccurrenceDetail = {
  summary: {
    id: 5, version: 3, category: "Water", target: "SP 206", group: "Water Treatment Unit", periodKey: "2026-W43",
    targetDate: null, windowStart: "2026-10-25", windowEnd: "2026-10-29", originalWindowEnd: "2026-10-29",
    status: "Open", late: false, itemsTotal: 1, itemsPerformed: 0, manual: false
  },
  frequencySnapshot: "Weekly (own)", originalTargetDate: null,
  items: [{ itemId: 1, label: "TAMC", progress: "None", sampleReference: null }], events: []
};

// The sentence being signed, exactly as shown under "Signature meaning".
const signedSentence = () => screen.getByText("Signature meaning").nextElementSibling?.textContent;
const fact = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;

const renderDialog = (onChanged = vi.fn()) =>
  render(<MemoryRouter><ThemeProvider theme={lightTheme}><OccurrenceDialog occurrenceId={5} onClose={() => {}} onChanged={onChanged} /></ThemeProvider></MemoryRouter>);

describe("OccurrenceDialog", () => {
  beforeEach(() => {
    startNewLabsSession();
    vi.mocked(getSignatureMeanings).mockResolvedValue({
      MonitoringOccurrenceSkipped: "Monitoring occurrence skipped",
      MonitoringOccurrenceWindowChangeRequested: "Monitoring occurrence window change requested"
    } as SignatureMeaningCatalogue);
    vi.mocked(MonitoringPlanService.getDetail).mockResolvedValue(detail);
  });
  afterEach(() => { cleanup(); vi.clearAllMocks(); });

  it("skips an occurrence through the shared signature dialog with one signature", async () => {
    vi.mocked(MonitoringPlanService.skip).mockResolvedValue({} as never);
    const onChanged = vi.fn();
    renderDialog(onChanged);

    const matchTitle = (_c: string, el: Element | null) =>
      el?.classList.contains("MuiDialogTitle-root") === true && el.textContent === "SP 206 – Week 43, 2026";
    expect(await screen.findByText(matchTitle)).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Skip" }));
    await user.type(screen.getByLabelText(/^Reason/), "Room closed for validation");
    await user.click(screen.getByRole("button", { name: "Continue to sign" }));

    expect(await screen.findByRole("dialog", { name: /^Electronic signature\s*Skip monitoring occurrence$/ })).toBeTruthy();
    await waitFor(() => expect(signedSentence()).toBe("Monitoring occurrence skipped"));
    expect(fact("Sampling point")).toBe("SP 206");
    expect(fact("Period")).toBe("Week 43, 2026");
    expect(fact("Window")).toBe("25 Oct 2026 – 29 Oct 2026");
    expect(fact("Reason")).toBe("Room closed for validation");
    expect(within(screen.getByRole("dialog", { name: /^Electronic signature/ }))
      .getByText("Skipping removes this occurrence from the work due. It cannot be undone.")).toBeTruthy();
    expect(screen.queryByText(/I am skipping/)).toBeNull();
    expect(screen.queryByLabelText(/^Second signer username/)).toBeNull();
    await user.type(screen.getByLabelText(/^Password/), "pw-1");
    await user.click(screen.getByRole("button", { name: "Sign and skip" }));

    await waitFor(() => expect(MonitoringPlanService.skip).toHaveBeenCalledWith(5, 3, {
      reason: "Room closed for validation", password: "pw-1"
    }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("starts a window change from the current dates", async () => {
    renderDialog();
    await screen.findByText(
      (_c, el) => el?.classList.contains("MuiDialogTitle-root") === true && el.textContent === "SP 206 – Week 43, 2026"
    );

    fireEvent.click(screen.getByRole("button", { name: "Change window" }));

    expect(dateFieldValue(/^New window end/)).toBe("2026-10-29");
    expect((screen.getByRole("button", { name: "Continue to sign" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows recorded meaning and context when changing the occurrence window", async () => {
    const user = userEvent.setup();
    renderDialog();
    await screen.findByText(
      (_c, el) => el?.classList.contains("MuiDialogTitle-root") === true && el.textContent === "SP 206 – Week 43, 2026"
    );

    await user.click(screen.getByRole("button", { name: "Change window" }));
    await user.type(screen.getByLabelText(/^Reason/), "Shift window for maintenance");
    await user.click(screen.getByRole("button", { name: "Continue to sign" }));

    await waitFor(() => expect(signedSentence()).toBe("Monitoring occurrence window change requested"));
    expect(fact("Sampling point")).toBe("SP 206");
    expect(fact("Window end")).toBe("29 Oct 2026 → 29 Oct 2026");
    expect(fact("Reason")).toBe("Shift window for maintenance");
    expect(screen.queryByText("Target date", { selector: "dt" })).toBeNull();
    expect(screen.queryByText(/I am changing the window/)).toBeNull();
  });

  it("shows the old and new dates that are sent, and keeps the current target date when it is cleared", async () => {
    const user = userEvent.setup();
    vi.mocked(MonitoringPlanService.getDetail).mockResolvedValue({
      ...detail, summary: { ...detail.summary, targetDate: "2026-10-27" }
    });
    vi.mocked(MonitoringPlanService.changeWindow).mockRejectedValue(new Error("refused"));
    renderDialog();
    await user.click(await screen.findByRole("button", { name: "Change window" }));
    const target = within(screen.getByRole("group", { name: /^New target date/ }));
    await user.click(target.getByRole("spinbutton", { name: "Day" }));
    await user.keyboard("{Control>}a{/Control}{Delete}");
    await user.type(screen.getByLabelText(/^Reason/), "  Room closed  ");
    await user.click(screen.getByRole("button", { name: "Continue to sign" }));

    expect(fact("Target date")).toBe("27 Oct 2026 (not changed)");
    expect(fact("Window end")).toBe("29 Oct 2026 → 29 Oct 2026");
    expect(fact("Reason")).toBe("Room closed");
    await user.type(screen.getByLabelText(/^Password/), "pw-1");
    await user.click(screen.getByRole("button", { name: "Sign and send for approval" }));
    await waitFor(() => expect(MonitoringPlanService.changeWindow).toHaveBeenCalledWith(5, 3, {
      reason: "Room closed", password: "pw-1", newTargetDate: null, newWindowEnd: "2026-10-29"
    }));
  });

  it("renders a lab chip for water occurrence with labSectionCode", async () => {
    vi.mocked(MonitoringPlanService.getDetail).mockResolvedValueOnce({
      ...detail,
      labSectionId: 2,
      labSectionCode: "FP"
    });
    renderDialog();
    expect(await screen.findByText("FP")).toBeTruthy();
  });

  it("offers Reload on 409 when changing window, refreshes version, and resubmits with the new version and same reason", async () => {
    const user = userEvent.setup();
    vi.mocked(MonitoringPlanService.getDetail)
      .mockResolvedValueOnce(detail)
      .mockResolvedValueOnce({ ...detail, summary: { ...detail.summary, version: 8 } });
    const conflict = new AxiosError("Conflict", undefined, undefined, undefined, {
      status: 409, statusText: "Conflict", headers: new AxiosHeaders(), config: { headers: new AxiosHeaders() }, data: { message: "Occurrence changed." }
    });
    vi.mocked(MonitoringPlanService.changeWindow)
      .mockRejectedValueOnce(conflict)
      .mockResolvedValueOnce({
        kind: "waiting", requestId: 91, deliveryWarning: null,
        request: { id: 91, version: 1, kind: "MonitoringWindowChange", status: "Waiting", requiredSigner: "MonitoringApprover" } as never
      });

    const onChanged = vi.fn();
    renderDialog(onChanged);
    await screen.findByText(
      (_c, el) => el?.classList.contains("MuiDialogTitle-root") === true && el.textContent === "SP 206 – Week 43, 2026"
    );
    await user.click(screen.getByRole("button", { name: "Change window" }));
    await user.type(screen.getByLabelText(/^Reason/), "Keep window reason");
    await user.click(screen.getByRole("button", { name: "Continue to sign" }));
    await user.type(await screen.findByLabelText(/^Password/), "pw-1");
    await user.click(screen.getByRole("button", { name: "Sign and send for approval" }));

    await user.click(await screen.findByRole("button", { name: "Reload" }));
    await waitFor(() => expect(MonitoringPlanService.getDetail).toHaveBeenCalledTimes(2));

    await user.type(screen.getByLabelText(/^Password/), "pw-1");
    await user.click(screen.getByRole("button", { name: "Sign and send for approval" }));
    await waitFor(() => expect(MonitoringPlanService.changeWindow).toHaveBeenNthCalledWith(2, 5, 8, {
      reason: "Keep window reason", password: "pw-1", newTargetDate: null, newWindowEnd: "2026-10-29"
    }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  });

  async function signWindow(user: ReturnType<typeof userEvent.setup>) {
    renderDialog();
    await screen.findByText(
      (_c, el) => el?.classList.contains("MuiDialogTitle-root") === true && el.textContent === "SP 206 – Week 43, 2026"
    );
    await user.click(screen.getByRole("button", { name: "Change window" }));
    await user.type(screen.getByLabelText(/^Reason/), "Keep window reason");
    await user.click(screen.getByRole("button", { name: "Continue to sign" }));
    await user.type(await screen.findByLabelText(/^Password/), "pw-1");
    await user.click(screen.getByRole("button", { name: "Sign and send for approval" }));
  }

  const refusal = (status: number, code: string, message: string) =>
    new AxiosError(message, undefined, undefined, undefined, {
      status, statusText: "Refused", headers: new AxiosHeaders(), config: { headers: new AxiosHeaders() },
      data: { success: false, message, errors: null, errorDetails: [{ code, params: {} }] }
    });

  it("offers Reload when a window change request is already waiting", async () => {
    const user = userEvent.setup();
    vi.mocked(MonitoringPlanService.changeWindow).mockRejectedValueOnce(
      refusal(400, "SignatureRequest.AlreadyWaiting", "A signature request is already waiting for this record."));
    await signWindow(user);
    expect(await screen.findByRole("button", { name: "Reload" })).toBeTruthy();
  });

  it("shows a failed Reload in the signing window, keeps the reason and retries", async () => {
    const user = userEvent.setup();
    vi.mocked(MonitoringPlanService.changeWindow).mockRejectedValueOnce(refusal(409, "Concurrency.RecordChanged", "Occurrence changed."));
    vi.mocked(MonitoringPlanService.getDetail)
      .mockResolvedValueOnce(detail)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(detail);
    await signWindow(user);
    await user.click(await screen.findByRole("button", { name: "Reload" }));
    expect(await screen.findByText("Could not load the occurrence.")).toBeTruthy();
    await user.type(screen.getByLabelText(/^Password/), "pw-1");
    expect((screen.getByRole("button", { name: "Sign and send for approval" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByText("Could not load the occurrence.")).toBeNull());
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect((screen.getByLabelText(/^Reason/) as HTMLTextAreaElement).value).toBe("Keep window reason");
  });
});
