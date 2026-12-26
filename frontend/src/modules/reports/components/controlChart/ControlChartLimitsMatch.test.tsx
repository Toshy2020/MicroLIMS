import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ControlChartTab } from "./ControlChartTab";
import { ControlChartService } from "../../services/ControlChartService";
import { getSignatureMeanings, type SignatureMeaningCatalogue } from "../../../../services/signatureMeaningService";
import { startNewLabsSession } from "../../../../hooks/myLabsCache";
import type { ControlChartResult, LimitReviewResult } from "../../types/controlChartTypes";
import * as fx from "../../reportsTestFixtures";
import { deferred, showReport, signInSectionHead } from "../../reportsTestRender";

vi.mock("../../services/ControlChartService", () => ({
  ControlChartService: { getChart: vi.fn(), getLimitReview: vi.fn(), applyLimits: vi.fn(), exportPoints: vi.fn(), exportReview: vi.fn() }
}));
vi.mock("../../services/ReportingService", () => ({
  ReportingService: { getFilterOptions: vi.fn().mockResolvedValue({ testCodes: [], subjectNames: [], categories: [] }), getQualitativeEvents: vi.fn() }
}));
vi.mock("../../../../services/signatureMeaningService", () => ({ getSignatureMeanings: vi.fn() }));
vi.mock("../../../../services/masterDataOptions", () => ({
  masterDataOptions: { getDepartments: vi.fn().mockResolvedValue([{ id: 1, name: "Production", rooms: [{ id: 2, name: "Filling Room" }] }]) }
}));

beforeEach(() => {
  startNewLabsSession();
  signInSectionHead();
  fx.storeChartSession();
  vi.mocked(getSignatureMeanings).mockResolvedValue({ MasterDataChanged: "Master data changed" } as SignatureMeaningCatalogue);
  vi.mocked(ControlChartService.getChart).mockReset().mockResolvedValue(fx.chartResult());
  vi.mocked(ControlChartService.getLimitReview).mockReset().mockResolvedValue(fx.reviewResult());
  vi.mocked(ControlChartService.applyLimits).mockReset().mockResolvedValue([]);
});
afterEach(() => { cleanup(); sessionStorage.clear(); localStorage.clear(); });

type User = ReturnType<typeof userEvent.setup>;
const isOff = (el: HTMLElement) => el.getAttribute("aria-disabled") === "true";
const reasonOf = (el: HTMLElement) =>
  (el.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ");

async function setActionK(user: User, value: string) {
  const section = screen.queryByRole("button", { name: /Limit calculation/ });
  if (section && section.getAttribute("aria-expanded") === "false") await user.click(section);
  const field = screen.getByRole("spinbutton", { name: "Action k" });
  await user.clear(field);
  await user.type(field, value);
}

async function signApply(user: User) {
  await user.type(screen.getByLabelText(/Reason for change/), "Annual review");
  await user.click(screen.getByRole("button", { name: /Sign & apply/ }));
  await screen.findByText("Master data changed");
  await user.type(screen.getByLabelText(/^Password/), "pw-1");
  await user.click(screen.getByRole("button", { name: "Sign & apply (1)" }));
}

const applyButton = () => screen.getByRole("button", { name: "Apply to configuration" });
const fetches = (fn: unknown, n: number) => waitFor(() => expect(vi.mocked(fn as () => void).mock.calls.length).toBe(n));

describe("limits applied from the chart match what is on screen", () => {
  it("cannot apply while waiting or after a failed load, and applies the new basis after Retry", async () => {
    const user = userEvent.setup();
    showReport(<ControlChartTab />);
    await screen.findByRole("button", { name: "Apply to configuration" });
    await waitFor(() => expect(isOff(applyButton())).toBe(false));

    vi.mocked(ControlChartService.getChart).mockRejectedValueOnce(new Error("down"));
    await setActionK(user, "4");
    // Still waiting for the delay: the screen shows the 3 sigma result.
    expect(isOff(applyButton())).toBe(true);
    await screen.findByText(/still shows the previous settings/);
    expect(isOff(applyButton())).toBe(true);
    expect(reasonOf(applyButton())).toMatch(/previous settings/);
    expect(screen.getByText(/Proposed limits · mean \+ 2 \/ 3/)).toBeTruthy();
    applyButton().focus();
    expect(document.activeElement).toBe(applyButton());
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("dialog")).toBeNull();

    vi.mocked(ControlChartService.getChart).mockResolvedValueOnce(fx.chartResult({}, 13, 21));
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(isOff(applyButton())).toBe(false));
    expect(screen.queryByText(/still shows the previous settings/)).toBeNull();
    expect(screen.getByText(/Proposed limits · mean \+ 2 \/ 4/)).toBeTruthy();

    await user.click(applyButton());
    expect(screen.getByText(/Basis: mean \+ 2 \/ 4/)).toBeTruthy();
    expect((screen.getByLabelText("New action limit for Filling Room") as HTMLInputElement).value).toBe("21");
    await signApply(user);
    await waitFor(() => expect(ControlChartService.applyLimits).toHaveBeenCalledTimes(1));
    const [c, settings, items] = vi.mocked(ControlChartService.applyLimits).mock.calls[0];
    expect(c).toEqual({ testCode: "EM_TAMC", category: "EnvironmentalMonitoring", approvedOnly: false, fromDate: "2026-01-01", toDate: "2026-06-30" });
    expect(settings.actionK).toBe(4);
    expect(items).toEqual([expect.objectContaining({ alertLimit: 13, actionLimit: 21 })]);
  });

  it("cannot apply while the chart reloads after applying", async () => {
    const user = userEvent.setup();
    showReport(<ControlChartTab />);
    await screen.findByRole("button", { name: "Apply to configuration" });
    const reload = deferred<ControlChartResult>();
    vi.mocked(ControlChartService.getChart).mockReturnValueOnce(reload.promise);
    await user.click(applyButton());
    await signApply(user);
    await fetches(ControlChartService.getChart, 2);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(isOff(applyButton())).toBe(true);
    await act(async () => reload.resolve(fx.chartResult()));
    expect(isOff(applyButton())).toBe(false);
  });
});

describe("limits applied from the review match what is on screen", () => {
  it("gates Apply selected and Add all, drops the selection on a new result and sends the shown basis", async () => {
    const user = userEvent.setup();
    showReport(<ControlChartTab />);
    await user.click(screen.getByRole("tab", { name: /Limit review/ }));
    const box = async () => (await screen.findByRole("checkbox", { name: "Select Filling Room" })) as HTMLInputElement;
    await user.click(await box());
    const apply = () => screen.getByRole("button", { name: /Apply selected/ });
    const addAll = () => screen.getByRole("button", { name: "Add all to report" });

    const next = deferred<LimitReviewResult>();
    vi.mocked(ControlChartService.getLimitReview).mockReturnValueOnce(next.promise);
    await setActionK(user, "4");
    expect(isOff(apply())).toBe(true);
    expect(isOff(addAll())).toBe(true);
    await fetches(ControlChartService.getLimitReview, 2);
    expect(reasonOf(addAll())).toMatch(/previous settings/);
    await user.click(addAll());
    expect(ControlChartService.getChart).toHaveBeenCalledTimes(1);

    await act(async () => next.reject(new Error("down")));
    expect(screen.getByText(/still shows the previous settings/)).toBeTruthy();
    expect(isOff(apply())).toBe(true);
    expect(isOff(addAll())).toBe(true);
    expect(screen.getByText(/Proposed limits: mean \+ 2 \/ 3/)).toBeTruthy();

    vi.mocked(ControlChartService.getLimitReview).mockResolvedValueOnce(fx.reviewResult(13, 21));
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(isOff(addAll())).toBe(false));
    expect((await box()).checked).toBe(false);
    expect(screen.getByRole("button", { name: "Apply selected (0)" })).toBeTruthy();

    await user.click(await box());
    await user.click(apply());
    expect(screen.getByText(/Basis: mean \+ 2 \/ 4/)).toBeTruthy();
    await signApply(user);
    await waitFor(() => expect(ControlChartService.applyLimits).toHaveBeenCalledTimes(1));
    const [, settings, items] = vi.mocked(ControlChartService.applyLimits).mock.calls[0];
    expect(settings.actionK).toBe(4);
    expect(items).toEqual([expect.objectContaining({ alertLimit: 13, actionLimit: 21 })]);
  });
});
