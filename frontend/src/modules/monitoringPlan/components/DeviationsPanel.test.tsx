import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "@mui/material";
import { lightTheme } from "../../../theme";
import { startNewLabsSession } from "../../../hooks/myLabsCache";
import { getSignatureMeanings, type SignatureMeaningCatalogue } from "../../../services/signatureMeaningService";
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
  render(<ThemeProvider theme={lightTheme}><DeviationsPanel onPick={onPick} /></ThemeProvider>);

const matchP = (text: string) => (_c: string, el: Element | null) => el?.tagName === "P" && el.textContent === text;

describe("DeviationsPanel", () => {
  beforeEach(() => {
    startNewLabsSession();
    vi.mocked(getSignatureMeanings).mockResolvedValue({
      MonitoringDeviationClosed: "Monitoring deviation closed"
    } as SignatureMeaningCatalogue);
    vi.mocked(MonitoringDeviationApi.list).mockResolvedValue(list);
  });
  afterEach(() => { cleanup(); vi.clearAllMocks(); });

  it("lists missed occurrences once per sampling point, with their dates, apart from excursions", async () => {
    const onPick = vi.fn();
    renderPanel(onPick);

    expect(await screen.findByText(matchP("Missed occurrences · 2 sampling point(s)"))).toBeTruthy();
    expect(screen.getAllByText("SP 206")).toHaveLength(1);
    expect(screen.getByText(matchP("Results over the action limit · 1"))).toBeTruthy();

    fireEvent.click(screen.getByLabelText("SP 206, 15 Jan"));
    expect(onPick).toHaveBeenCalledWith(102);
    fireEvent.click(screen.getByText("Open the follow-up sampling"));
    expect(onPick).toHaveBeenCalledWith(500);
  });

  it("closes the selected group: the details first, then the signature dialog with both signatures", async () => {
    vi.mocked(MonitoringDeviationApi.close).mockResolvedValue(2);
    renderPanel();
    await screen.findByText(matchP("Missed occurrences · 2 sampling point(s)"));

    fireEvent.click(screen.getByLabelText("Select SP 206"));
    fireEvent.click(screen.getByRole("button", { name: "Close selected (2)" }));
    fireEvent.click(screen.getByLabelText("Not applicable: it was before the plan went live"));
    const next = screen.getByRole("button", { name: "Continue to sign" }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: "The plan went live in October" } });
    fireEvent.click(next);

    // The shared signature dialog: who signs, what it means, then the passwords.
    expect(await screen.findByText("Electronic Signature")).toBeTruthy();
    expect((await screen.findByText("Monitoring deviation closed")).closest('[role="alert"]')).toBeTruthy();
    expect(screen.getByText(/I am closing 2 monitoring deviation\(s\)/)).toBeTruthy();
    expect(screen.getByText(/Reason: The plan went live in October/)).toBeTruthy();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/^Password/), "pw-1");
    await user.type(screen.getByLabelText(/^Second signer username/), "approver");
    await user.type(screen.getByLabelText(/^Second signer password/), "pw-2");
    await user.click(screen.getByRole("button", { name: "Sign" }));

    await waitFor(() => expect(MonitoringDeviationApi.close).toHaveBeenCalledTimes(1));
    expect(MonitoringDeviationApi.close).toHaveBeenCalledWith([1, 2], "NotApplicableBeforeGoLive", {
      reason: "The plan went live in October", password: "pw-1", secondSignerUsername: "approver", secondSignerPassword: "pw-2"
    });
    expect(await screen.findByText("Closed 2 deviation(s).")).toBeTruthy();
  });

  it("does not let missed occurrences and excursions be closed together", async () => {
    renderPanel();
    await screen.findByText(matchP("Missed occurrences · 2 sampling point(s)"));

    fireEvent.click(screen.getByLabelText("Select SP 303"));
    fireEvent.click(screen.getByLabelText("Select MD-2026-00009"));

    expect((screen.getByRole("button", { name: "Close selected (2)" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/not both/)).toBeTruthy();
  });

  it("scans on demand and reports what it opened", async () => {
    vi.mocked(MonitoringDeviationApi.scan).mockResolvedValue({ missedOpened: 3, excursionsOpened: 1, followUpsCreated: 1 });
    renderPanel();
    await screen.findByText(matchP("Missed occurrences · 2 sampling point(s)"));

    fireEvent.click(screen.getByText("Scan now"));

    expect(await screen.findByText("Opened 3 for missed occurrences and 1 for results over the action limit.")).toBeTruthy();
  });
});
