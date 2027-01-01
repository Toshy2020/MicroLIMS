import { AxiosError, AxiosHeaders } from "axios";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "@mui/material";
import { lightTheme } from "../../../theme";
import { startNewLabsSession } from "../../../hooks/myLabsCache";
import { getSignatureMeanings, type SignatureMeaningCatalogue } from "../../../services/signatureMeaningService";
import { MemoryRouter } from "react-router-dom";
import type { SignatureRequestDto } from "../../../services/signatureRequestService";
import { DeviationsPanel } from "./DeviationsPanel";
import { MonitoringDeviationApi } from "../services/MonitoringPlanService";
import type { Deviation, DeviationList } from "../types";

vi.mock("../../../contexts/AuthContext", () => ({
  useHasPermission: () => true,
  useAuth: () => ({ fullName: "Head One", username: "head", role: "SectionHead" }),
  useOptionalAuth: () => ({ fullName: "Head One", username: "head", role: "SectionHead", permissions: [] })
}));
vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn()
}));
vi.mock("../services/MonitoringPlanService", () => ({
  MonitoringDeviationApi: { list: vi.fn(), scan: vi.fn(), close: vi.fn() }
}));

const missed = (id: number, target: string, windowEnd: string): Deviation => ({
  id, version: 1, number: `MD-2026-0000${id}`, kind: "MissedOccurrence", status: "Open", occurrenceId: 100 + id,
  category: "Water", target, group: "Water Treatment Unit", periodKey: `2026-W0${id}`, targetDate: null,
  windowStart: windowEnd, windowEnd, description: `${target}: nothing was sampled.`, openedAt: "2026-10-23T08:00:00Z",
  dueDate: "2026-11-22", pastDue: false, followUpOccurrenceId: null, closure: null, closureReason: null, closedAt: null
});

const excursion: Deviation = {
  ...missed(9, "SP 303", "2026-10-20"), kind: "ActionLimitExceeded", description: "SP 303: TAMC over the action limit (sample W-9).",
  followUpOccurrenceId: 500
};

const list: DeviationList = {
  openCount: 4, pastDueCount: 0,
  items: [missed(1, "SP 206", "2026-01-08"), missed(2, "SP 206", "2026-01-15"), missed(3, "SP 303", "2026-01-09"), excursion]
};

const renderPanel = (onPick = vi.fn()) =>
  render(<ThemeProvider theme={lightTheme}><MemoryRouter><DeviationsPanel onPick={onPick} /></MemoryRouter></ThemeProvider>);

const matchP = (text: string) => (_c: string, el: Element | null) => el?.tagName === "P" && el.textContent === text;

describe("DeviationsPanel", () => {
  beforeEach(() => {
    // The panel leaves the year out of this year's dates; the records below are of 2026.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-15T10:00:00Z") });
    startNewLabsSession();
    vi.mocked(getSignatureMeanings).mockResolvedValue({
      MonitoringDeviationClosureRequested: "Monitoring deviation closure requested"
    } as SignatureMeaningCatalogue);
    vi.mocked(MonitoringDeviationApi.list).mockResolvedValue(list);
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

  it("lists missed occurrences once per sampling point, with their dates, apart from excursions", async () => {
    const onPick = vi.fn();
    renderPanel(onPick);

    expect(await screen.findByText(matchP("Missed occurrences · 2 sampling point(s)"))).toBeTruthy();
    expect(screen.getAllByText("SP 206")).toHaveLength(1);
    expect(screen.getByText(matchP("Results over the action limit · 1"))).toBeTruthy();

    await userEvent.click(screen.getByLabelText("SP 206, 15 Jan"));
    expect(onPick).toHaveBeenCalledWith(102);
    await userEvent.click(screen.getByText("Open the follow-up sampling"));
    expect(onPick).toHaveBeenCalledWith(500);
  });

  it("sends a closure request with own signature only and shows Sent for signature on 202 Waiting", async () => {
    vi.mocked(MonitoringDeviationApi.close).mockResolvedValue({
      kind: "waiting",
      requestId: 91,
      deliveryWarning: null,
      request: {
        id: 91, version: 1, kind: "MonitoringDeviationClose", status: "Waiting", requiredSigner: "MonitoringApprover"
      } as SignatureRequestDto
    });
    renderPanel();
    await screen.findByText(matchP("Missed occurrences · 2 sampling point(s)"));

    const user = userEvent.setup();
    await user.click(screen.getByLabelText("Select SP 206"));
    await user.click(screen.getByRole("button", { name: "Close selected (2)" }));
    await user.click(screen.getByLabelText("Not applicable: it was before the plan went live"));
    const next = screen.getByRole("button", { name: "Continue to sign" }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    await user.type(screen.getByLabelText(/^Reason/), "The plan went live in October");
    await user.click(next);

    // The shared signature dialog: own password only (no second signer fields).
    expect(await screen.findByRole("dialog", { name: /^Electronic signature\s*Close monitoring deviations$/ })).toBeTruthy();
    expect((await screen.findByText("Signature meaning")).nextElementSibling?.textContent).toBe("Monitoring deviation closure requested");
    const fact = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;
    expect(fact("Number of deviations")).toBe("2");
    expect(fact("Deviations")).toBe(list.items.filter((d) => d.target === "SP 206").map((d) => `${d.number} (${d.target})`).join("\n"));
    expect(fact("Closure")).toBe("Not applicable: it was before the plan went live");
    expect(fact("Reason")).toBe("The plan went live in October");
    expect(screen.getByText("Close monitoring deviations")).toBeTruthy();
    expect(within(screen.getByRole("dialog", { name: /^Electronic signature/ }))
      .getByText("The missed occurrences are skipped, so they stop counting against the plan. This cannot be undone.")).toBeTruthy();
    expect(screen.queryByLabelText(/^Second signer username/)).toBeNull();
    expect(screen.queryByLabelText(/^Second signer password/)).toBeNull();
    await user.type(screen.getByLabelText(/^Password/), "pw-1");
    await user.click(screen.getByRole("button", { name: "Sign and send for approval" }));

    await waitFor(() => expect(MonitoringDeviationApi.close).toHaveBeenCalledTimes(1));
    expect(MonitoringDeviationApi.close).toHaveBeenCalledWith([{ id: 1, version: 1 }, { id: 2, version: 1 }], "NotApplicableBeforeGoLive", {
      reason: "The plan went live in October", password: "pw-1"
    });
    expect(await screen.findByText(/Sent for signature\. Nothing has changed yet\./)).toBeTruthy();
    expect((await screen.findByRole("link", { name: "View request" })).getAttribute("href")).toBe("/signature-requests/91");
    expect(screen.queryByText("Closed 2 deviation(s).")).toBeNull();
  });

  it("does not let missed occurrences and excursions be closed together", async () => {
    renderPanel();
    await screen.findByText(matchP("Missed occurrences · 2 sampling point(s)"));

    await userEvent.click(screen.getByLabelText("Select SP 303"));
    await userEvent.click(screen.getByLabelText("Select MD-2026-00009"));

    expect((screen.getByRole("button", { name: "Close selected (2)" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/not both/)).toBeTruthy();
  });

  it("scans on demand and reports what it opened", async () => {
    vi.mocked(MonitoringDeviationApi.scan).mockResolvedValue({ missedOpened: 3, excursionsOpened: 1, followUpsCreated: 1 });
    renderPanel();
    await screen.findByText(matchP("Missed occurrences · 2 sampling point(s)"));

    await userEvent.click(screen.getByText("Scan now"));

    expect(await screen.findByText("Opened 3 for missed occurrences and 1 for results over the action limit.")).toBeTruthy();
  });

  it("offers Reload on 409, refreshes list without clearing selection, and resubmits with the same reason", async () => {
    const user = userEvent.setup();
    const conflict = new AxiosError("Conflict", undefined, undefined, undefined, {
      status: 409, statusText: "Conflict", headers: new AxiosHeaders(), config: { headers: new AxiosHeaders() }, data: { message: "Deviations changed." }
    });
    vi.mocked(MonitoringDeviationApi.close)
      .mockRejectedValueOnce(conflict)
      .mockResolvedValueOnce({
        kind: "waiting", requestId: 92, deliveryWarning: null,
        request: { id: 92, version: 1, kind: "MonitoringDeviationClose", status: "Waiting", requiredSigner: "MonitoringApprover" } as SignatureRequestDto
      });
    renderPanel();
    await screen.findByText(matchP("Missed occurrences · 2 sampling point(s)"));

    await user.click(screen.getByLabelText("Select SP 206"));
    await user.click(screen.getByRole("button", { name: "Close selected (2)" }));
    await user.type(screen.getByLabelText(/^Reason/), "Keep deviation reason");
    await user.click(screen.getByRole("button", { name: "Continue to sign" }));
    await user.type(await screen.findByLabelText(/^Password/), "pw-1");
    await user.click(screen.getByRole("button", { name: "Sign and send for approval" }));

    await user.click(await screen.findByRole("button", { name: "Reload" }));
    await waitFor(() => expect(MonitoringDeviationApi.list).toHaveBeenCalledTimes(2));

    await user.type(screen.getByLabelText(/^Password/), "pw-1");
    await user.click(screen.getByRole("button", { name: "Sign and send for approval" }));
    await waitFor(() => expect(MonitoringDeviationApi.close).toHaveBeenNthCalledWith(2, [{ id: 1, version: 1 }, { id: 2, version: 1 }], "Justified", {
      reason: "Keep deviation reason", password: "pw-1"
    }));
  });

  const refusal = (status: number, code: string, message: string) =>
    new AxiosError(message, undefined, undefined, undefined, {
      status, statusText: "Refused", headers: new AxiosHeaders(), config: { headers: new AxiosHeaders() },
      data: { success: false, message, errors: null, errorDetails: [{ code, params: {} }] }
    });

  async function signSelection(user: ReturnType<typeof userEvent.setup>) {
    renderPanel();
    await screen.findByText(matchP("Missed occurrences · 2 sampling point(s)"));
    await user.click(screen.getByLabelText("Select SP 206"));
    await user.click(screen.getByRole("button", { name: "Close selected (2)" }));
    await user.type(screen.getByLabelText(/^Reason/), "Keep deviation reason");
    await user.click(screen.getByRole("button", { name: "Continue to sign" }));
    await user.type(await screen.findByLabelText(/^Password/), "pw-1");
    await user.click(screen.getByRole("button", { name: "Sign and send for approval" }));
  }

  it.each([
    ["Monitoring.DeviationAlreadyClosed", "MD-2026-00001 is already closed."],
    ["Monitoring.DeviationAwaitingSignature", "MD-2026-00001 is already waiting for a second signature."],
    ["SignatureRequest.AlreadyWaiting", "A signature request is already waiting for this record."]
  ])("offers Reload for %s, drops what can no longer be closed and says so", async (code, message) => {
    const user = userEvent.setup();
    vi.mocked(MonitoringDeviationApi.close)
      .mockRejectedValueOnce(refusal(400, code, message))
      .mockRejectedValueOnce(refusal(400, "Monitoring.ReasonTooShort", "Still refused."));
    vi.mocked(MonitoringDeviationApi.list)
      .mockResolvedValueOnce(list)
      .mockResolvedValue({ ...list, items: [{ ...list.items[1], version: 4 }, list.items[2], excursion] });
    await signSelection(user);

    await user.click(await screen.findByRole("button", { name: "Reload" }));
    const dialog = within(screen.getByRole("dialog", { name: /^Electronic signature\s*Close monitoring deviations$/ }));
    expect(await dialog.findByText(/removed from your selection: MD-2026-00001 \(SP 206\)/)).toBeTruthy();

    await user.type(screen.getByLabelText(/^Password/), "pw-1");
    await user.click(screen.getByRole("button", { name: "Sign and send for approval" }));
    await waitFor(() => expect(MonitoringDeviationApi.close).toHaveBeenNthCalledWith(2, [{ id: 2, version: 4 }], "Justified", {
      reason: "Keep deviation reason", password: "pw-1"
    }));
    await user.click(await dialog.findByRole("button", { name: "Cancel" }));
    expect(await screen.findByText(/removed from your selection: MD-2026-00001/)).toBeTruthy();
  });

  it("does not let an empty selection be signed after Reload", async () => {
    const user = userEvent.setup();
    vi.mocked(MonitoringDeviationApi.close).mockRejectedValueOnce(
      refusal(400, "Monitoring.DeviationAlreadyClosed", "MD-2026-00001 is already closed."));
    vi.mocked(MonitoringDeviationApi.list)
      .mockResolvedValueOnce(list)
      .mockResolvedValue({ ...list, items: [list.items[2], excursion] });
    await signSelection(user);

    await user.click(await screen.findByRole("button", { name: "Reload" }));
    expect(await screen.findByText("Nothing in your selection can be closed any more. Cancel and choose again.")).toBeTruthy();
    await user.type(screen.getByLabelText(/^Password/), "pw-1");
    expect((screen.getByRole("button", { name: "Sign and send for approval" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows a failed Reload in the signing window, keeps the reason and retries", async () => {
    const user = userEvent.setup();
    vi.mocked(MonitoringDeviationApi.close).mockRejectedValueOnce(
      refusal(409, "Concurrency.RecordChanged", "Deviations changed."));
    vi.mocked(MonitoringDeviationApi.list)
      .mockResolvedValueOnce(list)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(list);
    await signSelection(user);

    await user.click(await screen.findByRole("button", { name: "Reload" }));
    const dialog = within(screen.getByRole("dialog", { name: /^Electronic signature\s*Close monitoring deviations$/ }));
    expect(await dialog.findByText("Could not load the deviations.")).toBeTruthy();
    await user.type(screen.getByLabelText(/^Password/), "pw-1");
    expect((screen.getByRole("button", { name: "Sign and send for approval" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(dialog.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(dialog.queryByText("Could not load the deviations.")).toBeNull());
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    expect((screen.getByLabelText(/^Reason/) as HTMLTextAreaElement).value).toBe("Keep deviation reason");
  });
});
