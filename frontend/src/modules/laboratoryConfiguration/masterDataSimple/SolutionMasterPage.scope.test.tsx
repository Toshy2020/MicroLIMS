import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { getMySections, laboratorySectionService } from "../../../services/laboratorySectionService";
import { uiStateService } from "../../../services/uiStateService";
import { resetUiStateCache } from "../../../hooks/useUiState";
import { resetSharedMyLabsRequests } from "../../../hooks/useMyLabs";
import { clearCachedLabs, startNewLabsSession } from "../../../hooks/myLabsCache";
import { SolutionMasterService, type SolutionMaster } from "./services/SolutionMasterService";
import { MaterialMasterService } from "./services/MaterialMasterService";
import { SolutionMasterPage } from "./SolutionMasterPage";

vi.mock("../../../services/laboratorySectionService", () => ({
  laboratorySectionService: { getSections: vi.fn(), getMySections: vi.fn() },
  getMySections: vi.fn()
}));
vi.mock("../../../services/uiStateService", () => ({
  uiStateService: { getAll: vi.fn(), set: vi.fn(), remove: vi.fn() }
}));
vi.mock("./services/SolutionMasterService", () => ({
  SolutionMasterService: {
    getAll: vi.fn(),
    getById: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    setActive: vi.fn()
  },
  isGeneralSolutionType: (t: string) => t === "Diluent" || t === "Reagent" || t === "Neutralizer"
}));
vi.mock("./services/MaterialMasterService", () => ({
  MaterialMasterService: { getAll: vi.fn() }
}));

const MICRO = { sectionId: 1, sectionCode: "MICRO", sectionName: "Microbiology Unit A", departmentId: 1, departmentCode: "QC", departmentName: "QC" };
const FP = { sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical Unit B", departmentId: 1, departmentCode: "QC", departmentName: "QC" };

const SOL_MICRO: SolutionMaster = {
  id: 1,
  name: "Peptone Buffer",
  type: "Diluent",
  shelfLifeValue: 7,
  shelfLifeUnit: "Days",
  finalVolumeMl: 1000,
  sectionId: 1,
  sectionName: "Microbiology Unit A",
  isActive: true,
  components: [],
  version: 1,
  sterilizationRequired: false,
  releaseRequired: false
} as unknown as SolutionMaster;

const SOL_FP: SolutionMaster = {
  id: 2,
  name: "Mobile Phase A",
  type: "MobilePhase",
  shelfLifeValue: 14,
  shelfLifeUnit: "Days",
  finalVolumeMl: 500,
  sectionId: 2,
  sectionName: "Physicochemical Unit B",
  isActive: true,
  components: [],
  version: 1,
  sterilizationRequired: false,
  releaseRequired: false
} as unknown as SolutionMaster;

function seedAuth(permissions: string[] = [PERMISSIONS.MASTER_DATA_MANAGE]) {
  const b64 = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, "");
  localStorage.setItem("microlims_token", `${b64({ alg: "none" })}.${b64({ role: "CustomMaster", permission: permissions })}.x`);
  localStorage.setItem("microlims_username", "sol.scope");
  localStorage.setItem("microlims_user_id", "51");
}

function renderAt(url = "/") {
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: (
          <PinnedLightTheme>
            <AuthProvider>
              <SolutionMasterPage />
            </AuthProvider>
          </PinnedLightTheme>
        )
      }
    ],
    { initialEntries: [url] }
  );
  const view = render(<RouterProvider router={router} />);
  return { ...view, router };
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  clearCachedLabs();
  resetSharedMyLabsRequests();
  resetUiStateCache();
  startNewLabsSession();
  seedAuth();
  vi.mocked(uiStateService.getAll).mockResolvedValue({});
  vi.mocked(uiStateService.set).mockResolvedValue(undefined);
  vi.mocked(SolutionMasterService.getAll).mockResolvedValue([SOL_MICRO, SOL_FP]);
  vi.mocked(MaterialMasterService.getAll).mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  clearCachedLabs();
  resetUiStateCache();
});

describe("SolutionMasterPage visible scope safety", () => {
  it("shows unavailable scope notice for unknown ?lab= instead of silently showing all sections; Open <lab> switches and fetches (items 9, 21)", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO]);
    vi.mocked(getMySections).mockResolvedValue([MICRO]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);

    renderAt("/?lab=NOPE");

    expect(await screen.findByText(/NOPE/)).toBeTruthy();
    expect(SolutionMasterService.getAll).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /Open Microbiology Unit A/i }));
    expect(await screen.findByText("Peptone Buffer")).toBeTruthy();
    expect(SolutionMasterService.getAll).toHaveBeenCalledTimes(1);
    const heading = screen.getByRole("heading", { level: 1 });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it("shows error with Retry when getMySections fails and recovers page on retry (items 9, 21)", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections).mockRejectedValueOnce(new Error("500"));
    vi.mocked(getMySections).mockRejectedValueOnce(new Error("500"));
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);

    renderAt("/?lab=MICRO");

    const retry = await screen.findByRole("button", { name: /retry/i });
    expect(SolutionMasterService.getAll).not.toHaveBeenCalled();

    vi.mocked(laboratorySectionService.getMySections).mockResolvedValueOnce([MICRO]);
    vi.mocked(getMySections).mockResolvedValueOnce([MICRO]);
    await user.click(retry);

    expect(await screen.findByText("Peptone Buffer")).toBeTruthy();
    expect(laboratorySectionService.getMySections).toHaveBeenCalledTimes(2);
  });

  it("shows 'All assigned laboratories' for Sections.ConfigureAll without ViewAll (r2 item 8)", async () => {
    seedAuth([PERMISSIONS.MASTER_DATA_MANAGE, "Sections.ConfigureAll"]);
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([]);
    vi.mocked(getMySections).mockResolvedValue([]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);

    renderAt("/");

    expect(await screen.findByText("Peptone Buffer")).toBeTruthy();
    expect(screen.queryByText(/No laboratory sections assigned/i)).toBeNull();
    expect(screen.getByText(/Laboratory:\s*All assigned laboratories/i)).toBeTruthy();
  });

  it("resets section filter when going from ?lab=MICRO to no ?lab= and derives label from section filter only (items 4, 13)", async () => {
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);

    const { router } = renderAt("/?lab=MICRO");
    expect(await screen.findByText(/Laboratory:\s*Microbiology Unit A/i)).toBeTruthy();
    expect(screen.getByText("Peptone Buffer")).toBeTruthy();
    expect(screen.queryByText("Mobile Phase A")).toBeNull();

    await act(async () => {
      await router.navigate("/");
    });
    expect(await screen.findByText(/Laboratory:\s*All assigned laboratories/i)).toBeTruthy();
    expect(await screen.findByText("Mobile Phase A")).toBeTruthy();
  });

  it("clears old rows while a new lab loads and discards late responses (items 5, 13)", async () => {
    let resolveSlowMicro!: (v: SolutionMaster[]) => void;
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);
    vi.mocked(SolutionMasterService.getAll)
      .mockReturnValueOnce(new Promise((r) => { resolveSlowMicro = r; }))
      .mockResolvedValueOnce([SOL_FP]);

    const { router } = renderAt("/?lab=MICRO");
    await waitFor(() => expect(SolutionMasterService.getAll).toHaveBeenCalledTimes(1));

    await act(async () => {
      await router.navigate("/?lab=FP");
    });
    expect(await screen.findByText("Mobile Phase A")).toBeTruthy();

    resolveSlowMicro([SOL_MICRO]);
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText("Peptone Buffer")).toBeNull();
    expect(screen.getByText("Mobile Phase A")).toBeTruthy();
  });

  it("handles in-place ?lab= switch with open SolutionMasterDialog: clean closes, dirty cancel keeps, dirty confirm closes (items 3, 19)", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);

    const { router } = renderAt("/?lab=MICRO");
    expect(await screen.findByText("Peptone Buffer")).toBeTruthy();

    // Clean dialog closes
    await user.click(screen.getByRole("button", { name: /add solution/i }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
    await act(async () => {
      await router.navigate("/?lab=FP");
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("Mobile Phase A")).toBeTruthy();

    // Dirty dialog prompts on switch to unavailable lab
    await user.click(screen.getByRole("button", { name: /add solution/i }));
    const nameInput = await screen.findByRole("textbox", { name: /solution name/i });
    await user.type(nameInput, "Dirty Solution");
    await act(async () => {
      await router.navigate("/?lab=NOPE");
    });

    expect(await screen.findByRole("alertdialog", { name: /discard/i })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^cancel$/i }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: /discard/i })).toBeNull());
    expect((screen.getByRole("textbox", { name: /solution name/i }) as HTMLInputElement).value).toBe("Dirty Solution");
    expect(screen.getByText(/Laboratory:\s*Physicochemical Unit B/i)).toBeTruthy();

    await act(async () => {
      await router.navigate("/?lab=NOPE");
    });
    expect(await screen.findByRole("alertdialog", { name: /discard/i })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /discard changes/i }));
    expect(await screen.findByText(/NOPE/)).toBeTruthy();
  });

  it("403 on refresh clears rows/actions and shows persistent refusal with refusedTitle (item 18)", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO]);
    vi.mocked(getMySections).mockResolvedValue([MICRO]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO]);
    vi.mocked(SolutionMasterService.getAll)
      .mockResolvedValueOnce([SOL_MICRO])
      .mockRejectedValueOnce({ response: { status: 403, data: { message: "Solution access revoked." } } });

    renderAt("/?lab=MICRO");
    expect(await screen.findByText("Peptone Buffer")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /refresh/i }));
    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert.textContent).toContain("Access to this laboratory was refused");
      expect(alert.textContent).toContain("Solution access revoked.");
    });
    expect(screen.queryByText("Peptone Buffer")).toBeNull();
    expect(screen.getByRole("button", { name: /add solution/i }).hasAttribute("disabled")).toBe(true);
  });

  it("handles in-place ?lab= switch with activate/deactivate ReasonDialog: clean closes, dirty asks, cancel keeps (r2 item 3)", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);

    const { router } = renderAt("/?lab=MICRO");
    expect(await screen.findByText("Peptone Buffer")).toBeTruthy();

    // Open deactivate dialog cleanly -> switch closes it
    await user.click(screen.getByRole("button", { name: /actions/i }));
    await user.click(await screen.findByRole("menuitem", { name: /deactivate/i }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
    await act(async () => {
      await router.navigate("/?lab=FP");
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("Mobile Phase A")).toBeTruthy();

    // Open deactivate dialog, type a reason -> switch to NOPE prompts, Cancel keeps dialog + reason + FP
    await user.click(screen.getByRole("button", { name: /actions/i }));
    await user.click(await screen.findByRole("menuitem", { name: /deactivate/i }));
    const reasonInput = await screen.findByRole("textbox", { name: /reason/i });
    await user.type(reasonInput, "Superseded formula");

    await act(async () => {
      await router.navigate("/?lab=NOPE");
    });
    expect(await screen.findByRole("alertdialog", { name: /discard/i })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^cancel$/i }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: /discard/i })).toBeNull());
    expect((screen.getByRole("textbox", { name: /reason/i }) as HTMLInputElement).value).toBe("Superseded formula");
    expect(screen.getByText(/Laboratory:\s*Physicochemical Unit B/i)).toBeTruthy();

    await act(async () => {
      await router.navigate("/?lab=NOPE");
    });
    expect(await screen.findByRole("alertdialog", { name: /discard/i })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /discard changes/i }));
    expect(await screen.findByText(/NOPE/)).toBeTruthy();
  });

  it("closes a clean edit dialog when scope becomes unavailable so it never returns as a new-record form (r2 item 4)", async () => {
    const user = userEvent.setup();
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(getMySections).mockResolvedValue([MICRO, FP]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO, FP]);

    const { router } = renderAt("/?lab=MICRO");
    expect(await screen.findByText("Peptone Buffer")).toBeTruthy();

    await user.click(screen.getByText("Peptone Buffer"));
    expect(await screen.findByText(/Edit Solution Master:\s*Peptone Buffer/i)).toBeTruthy();

    await act(async () => {
      await router.navigate("/?lab=NOPE");
    });
    expect(await screen.findByText(/NOPE/)).toBeTruthy();
    await act(async () => {
      await router.navigate("/?lab=MICRO");
    });
    expect(await screen.findByText("Peptone Buffer")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps Add Solution enabled after a failed non-403 initial list load (r2 item 5)", async () => {
    vi.mocked(laboratorySectionService.getMySections).mockResolvedValue([MICRO]);
    vi.mocked(getMySections).mockResolvedValue([MICRO]);
    vi.mocked(laboratorySectionService.getSections).mockResolvedValue([MICRO]);
    vi.mocked(SolutionMasterService.getAll).mockRejectedValueOnce(new Error("500"));

    renderAt("/?lab=MICRO");
    await waitFor(() => expect(SolutionMasterService.getAll).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("button", { name: /add solution/i }).hasAttribute("disabled")).toBe(false));
    // The table stops loading: the error is not shown above rows that load forever.
    await waitFor(() => expect(document.querySelectorAll(".MuiSkeleton-root").length).toBe(0));
    expect(screen.getByRole("alert")).toBeTruthy();
  });
});
