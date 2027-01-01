import { AxiosError, AxiosHeaders } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Link, MemoryRouter, RouterProvider } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { masterDataOptions } from "../../../services/masterDataOptions";
import { AuditSearchService } from "../../auditSearch/services/AuditSearchService";
import { ReceivingConfigurationPage } from "./ReceivingConfigurationPage";

vi.mock("../../auditSearch/services/AuditSearchService", () => ({
  AuditSearchService: { getForEntity: vi.fn(async () => []) }
}));

vi.mock("../../../services/masterDataOptions", () => ({
  masterDataOptions: {
    getSamplers: vi.fn(),
    createSampler: vi.fn(),
    updateSampler: vi.fn(),
    deleteSampler: vi.fn(),
    getCausesOfTesting: vi.fn(),
    createCauseOfTesting: vi.fn(),
    updateCauseOfTesting: vi.fn(),
    deleteCauseOfTesting: vi.fn(),
    getProductionStages: vi.fn(),
    createProductionStage: vi.fn(),
    updateProductionStage: vi.fn(),
    deleteProductionStage: vi.fn()
  }
}));

function makeError(status: number, message: string) {
  const headers = new AxiosHeaders();
  return new AxiosError(message, "ERR_BAD_REQUEST", undefined, undefined, {
    status,
    statusText: "Error",
    headers,
    config: { headers },
    data: { message }
  });
}

function renderPage() {
  localStorage.setItem("microlims_token", "h.e30=.s");
  localStorage.setItem("microlims_user_id", "1");
  localStorage.setItem("microlims_permissions", JSON.stringify([PERMISSIONS.MASTER_DATA_MANAGE, PERMISSIONS.AUDIT_VIEW]));
  return render(
    <PinnedLightTheme>
      <AuthProvider>
        <MemoryRouter>
          <ReceivingConfigurationPage />
        </MemoryRouter>
      </AuthProvider>
    </PinnedLightTheme>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.mocked(masterDataOptions.getSamplers).mockResolvedValue([{ id: 1, version: 2, name: "Sampler A" }]);
  vi.mocked(masterDataOptions.getCausesOfTesting).mockResolvedValue([{ id: 10, version: 3, name: "Routine release" }]);
  vi.mocked(masterDataOptions.getProductionStages).mockResolvedValue([{ id: 20, version: 4, name: "Bulk tablet", role: "Bulk", isActive: true }]);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("ReceivingConfigurationPage", () => {
  it("loads all three lists with AbortSignals and opens History buttons with record names", async () => {
    renderPage();

    expect(await screen.findByText("Sampler A")).toBeTruthy();
    expect(await screen.findByText("Routine release")).toBeTruthy();
    expect(await screen.findByText("Bulk tablet")).toBeTruthy();

    expect(masterDataOptions.getSamplers).toHaveBeenCalledWith(expect.any(AbortSignal));
    expect(masterDataOptions.getCausesOfTesting).toHaveBeenCalledWith(expect.any(AbortSignal));
    expect(masterDataOptions.getProductionStages).toHaveBeenCalledWith(expect.any(AbortSignal));

    expect(screen.getByRole("button", { name: "History for Sampler A" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "History for Routine release" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "History for Bulk tablet" })).toBeTruthy();
  });

  it("opens inline rename panel, sends If-Match version, and handles 409 conflict reload", async () => {
    const user = userEvent.setup();
    vi.mocked(masterDataOptions.updateSampler)
      .mockRejectedValueOnce(makeError(409, "Conflict"))
      .mockResolvedValueOnce({ id: 1, version: 6, name: "Sampler Renamed" });
    vi.mocked(masterDataOptions.getSamplers)
      .mockResolvedValueOnce([{ id: 1, version: 2, name: "Sampler A" }])
      .mockResolvedValueOnce([{ id: 1, version: 5, name: "Sampler Remote" }])
      .mockResolvedValueOnce([{ id: 1, version: 6, name: "Sampler Renamed" }]);

    renderPage();
    await screen.findByText("Sampler A");

    await user.click(screen.getByRole("button", { name: "Rename Sampler A" }));
    expect(await screen.findByText('Rename "Sampler A"')).toBeTruthy();

    const input = screen.getByLabelText("New sampler name");
    await user.clear(input);
    await user.type(input, "Sampler Renamed");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Someone else changed this item while you were editing it.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Reload latest" }));

    expect(await screen.findByText('Rename "Sampler Remote"')).toBeTruthy();
    expect(screen.getByText("Saved by someone else: Sampler Remote")).toBeTruthy();
    expect((screen.getByLabelText("New sampler name") as HTMLInputElement).value).toBe("Sampler Renamed");

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(masterDataOptions.updateSampler).toHaveBeenLastCalledWith(1, "Sampler Renamed", 5);
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Rename Sampler Renamed" }));
    });
  });

  it("focuses Cancel on destructive delete confirmation", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Sampler A");

    await user.click(screen.getByRole("button", { name: "Delete Sampler A" }));
    const dialog = await screen.findByRole("alertdialog");
    const cancelBtn = within(dialog).getByRole("button", { name: "Cancel" });
    await waitFor(() => {
      expect(document.activeElement).toBe(cancelBtn);
    });
  });

  it("shows failed load alert without saying None configured yet", async () => {
    vi.mocked(masterDataOptions.getSamplers).mockRejectedValueOnce(makeError(500, "Samplers unavailable"));
    renderPage();

    expect(await screen.findByText("Samplers unavailable")).toBeTruthy();
    expect(screen.queryByText("None configured yet. Add the first one above.")).toBeNull();
  });

  it("opens the history with the right record type for each list", async () => {
    const user = userEvent.setup();
    renderPage();
    for (const [name, entity, id] of [
      ["Sampler A", "Sampler", 1],
      ["Routine release", "CauseOfTesting", 10],
      ["Bulk tablet", "ProductionStage", 20]
    ] as const) {
      await user.click(await screen.findByRole("button", { name: `History for ${name}` }));
      const dialog = await screen.findByRole("dialog");
      expect(AuditSearchService.getForEntity).toHaveBeenLastCalledWith(entity, id);
      expect(within(dialog).getAllByText(new RegExp(name)).length).toBeGreaterThan(0);
      await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
  });

  it("asks before dropping a typed name on Escape, and returns focus to Rename", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Rename Sampler A" }));
    await user.type(screen.getByLabelText("New sampler name"), " changed");
    await user.keyboard("{Escape}");

    let question = await screen.findByRole("alertdialog");
    await user.click(within(question).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect((screen.getByLabelText("New sampler name") as HTMLInputElement).value).toBe("Sampler A changed");

    await user.click((await screen.findAllByRole("button", { name: "Cancel" }))[0]);
    question = await screen.findByRole("alertdialog");
    await user.click(within(question).getByRole("button", { name: "Discard" }));
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Rename Sampler A" }));
    });
    expect(masterDataOptions.updateSampler).not.toHaveBeenCalled();
  });

  it("asks before moving to another row, and returns focus to the add field after a delete", async () => {
    const user = userEvent.setup();
    vi.mocked(masterDataOptions.getSamplers).mockResolvedValue([
      { id: 1, version: 2, name: "Sampler A" },
      { id: 2, version: 2, name: "Sampler B" }
    ]);
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Rename Sampler A" }));
    await user.type(screen.getByLabelText("New sampler name"), " changed");
    await user.click(screen.getByRole("button", { name: "Rename Sampler B" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard" }));
    expect(await screen.findByText('Rename "Sampler B"')).toBeTruthy();
    await user.click((await screen.findAllByRole("button", { name: "Cancel" }))[0]);

    vi.mocked(masterDataOptions.deleteSampler).mockResolvedValue({} as Awaited<ReturnType<typeof masterDataOptions.deleteSampler>>);
    vi.mocked(masterDataOptions.getSamplers).mockResolvedValue([{ id: 1, version: 2, name: "Sampler A" }]);
    await user.click(await screen.findByRole("button", { name: "Delete Sampler B" }));
    await user.click(within(await screen.findByRole("alertdialog")).getAllByRole("button")[1]);
    await waitFor(() => expect(screen.queryByText("Sampler B")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("New sampler name")));
  });

  it.each(["New sampler name", "New cause of testing", "Production stage"])(
    "asks before leaving the page with something typed in %s",
    async (label) => {
      const user = userEvent.setup();
      const router = createMemoryRouter(
        [
          { path: "/lists", element: <><Link to="/other">Elsewhere</Link><ReceivingConfigurationPage /></> },
          { path: "/other", element: <div>Other page</div> }
        ],
        { initialEntries: ["/lists"] }
      );
      render(
        <PinnedLightTheme>
          <AuthProvider>
            <RouterProvider router={router} />
          </AuthProvider>
        </PinnedLightTheme>
      );
      await screen.findByText("Sampler A");
      await user.type(screen.getByLabelText(label), "Half typed");
      await user.click(screen.getByRole("link", { name: "Elsewhere" }));
      expect(await screen.findByRole("alertdialog")).toBeTruthy();
      expect(screen.queryByText("Other page")).toBeNull();
    }
  );

  it("keeps the list and shows the error when a later reload fails", async () => {
    const user = userEvent.setup();
    vi.mocked(masterDataOptions.createSampler).mockResolvedValueOnce({ id: 2, version: 1, name: "Sampler B" });
    renderPage();
    await screen.findByText("Sampler A");
    vi.mocked(masterDataOptions.getSamplers).mockRejectedValueOnce(makeError(500, "Samplers unavailable"));
    await user.type(screen.getByLabelText("New sampler name"), "Sampler B{Enter}");

    expect(await screen.findByText("Samplers unavailable")).toBeTruthy();
    expect(screen.getByText("Sampler A")).toBeTruthy();
  });
});

describe("Production stages", () => {
  const stageCard = async () => {
    await screen.findByText("Bulk tablet");
    return screen.getByRole("button", { name: "Rename Bulk tablet" });
  };

  it("adds with a role and deletes only after the question", async () => {
    const user = userEvent.setup();
    vi.mocked(masterDataOptions.createProductionStage).mockResolvedValue({ id: 21, version: 1, name: "Coating", role: "Other", isActive: true });
    vi.mocked(masterDataOptions.deleteProductionStage).mockResolvedValue({} as Awaited<ReturnType<typeof masterDataOptions.deleteProductionStage>>);
    renderPage();
    await stageCard();
    await user.type(screen.getByLabelText("Production stage"), "Coating{Enter}");
    await waitFor(() => {
      expect(masterDataOptions.createProductionStage).toHaveBeenCalledWith({ name: "Coating", role: "Other" });
    });

    await user.click(screen.getByRole("button", { name: "Delete Bulk tablet" }));
    expect(masterDataOptions.deleteProductionStage).not.toHaveBeenCalled();
    const question = await screen.findByRole("alertdialog");
    await user.click(within(question).getAllByRole("button")[1]);
    await waitFor(() => expect(masterDataOptions.deleteProductionStage).toHaveBeenCalledWith(20));
  });

  it("after a conflict takes the untouched role, keeps the typed name and saves the new version", async () => {
    const user = userEvent.setup();
    vi.mocked(masterDataOptions.updateProductionStage)
      .mockRejectedValueOnce(makeError(409, "Conflict"))
      .mockResolvedValueOnce({ id: 20, version: 6, name: "Mine", role: "Finished", isActive: true });
    renderPage();
    await user.click(await stageCard());
    vi.mocked(masterDataOptions.getProductionStages).mockResolvedValue([
      { id: 20, version: 5, name: "Theirs", role: "Finished", isActive: true }
    ]);
    const input = screen.getByLabelText("Production stage");
    await user.clear(input);
    await user.type(input, "Mine");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.click(await screen.findByRole("button", { name: "Reload latest" }));

    expect(await screen.findByText("Saved by someone else: Theirs")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(masterDataOptions.updateProductionStage).toHaveBeenLastCalledWith(20, { name: "Mine", role: "Finished" }, 5);
    });
  });

  it("shows a failed load without the empty text", async () => {
    vi.mocked(masterDataOptions.getProductionStages).mockRejectedValueOnce(makeError(500, "Stages unavailable"));
    renderPage();
    expect(await screen.findByText("Stages unavailable")).toBeTruthy();
    expect(screen.queryByText("None configured yet. Add the first one above.")).toBeNull();
  });
});
