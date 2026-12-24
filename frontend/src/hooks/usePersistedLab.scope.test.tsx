import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { resetUiStateCache } from "./useUiState";
import { usePersistedLab } from "./usePersistedLab";

const service = vi.hoisted(() => ({ getAll: vi.fn(), set: vi.fn(), remove: vi.fn() }));
vi.mock("../services/uiStateService", () => ({ uiStateService: service }));

const AVAILABLE = ["MICRO", "FP"];

function TabProbe({ name, available = AVAILABLE }: { name: string; available?: string[] }) {
  const [lab, setLab] = usePersistedLab(available);
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <section aria-label={name}>
      <output aria-label={`${name}-lab`}>{lab}</output>
      <output aria-label={`${name}-search`}>{location.search}</output>
      <button type="button" onClick={() => setLab("FP")}>{`${name}-choose-FP`}</button>
      <button type="button" onClick={() => setLab("MICRO")}>{`${name}-choose-MICRO`}</button>
      <button type="button" onClick={() => navigate("/")}>{`${name}-go-root`}</button>
    </section>
  );
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("microlims_user_id", "7");
  resetUiStateCache();
  service.set.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  resetUiStateCache();
});

describe("usePersistedLab scope safety", () => {
  it("never falls back silently when ?lab= names an unknown code", async () => {
    service.getAll.mockResolvedValue({ "nav.lastLab": "FP" });
    render(
      <MemoryRouter initialEntries={["/?lab=UNKNOWN"]}>
        <TabProbe name="tab1" />
      </MemoryRouter>
    );

    await waitFor(() => expect(service.getAll).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByLabelText("tab1-lab").textContent).toBe("");
  });

  it("never falls back silently when ?lab= names an unauthorised code", async () => {
    service.getAll.mockResolvedValue({ "nav.lastLab": "MICRO" });
    render(
      <MemoryRouter initialEntries={["/?lab=FP"]}>
        <TabProbe name="tab1" available={["MICRO"]} />
      </MemoryRouter>
    );

    await waitFor(() => expect(service.getAll).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByLabelText("tab1-lab").textContent).toBe("");
  });

  it("keeps two tabs independent: changing one tab never changes the other even without ?lab=", async () => {
    const user = userEvent.setup();
    service.getAll.mockResolvedValue({ "nav.lastLab": "MICRO" });
    render(
      <div>
        <MemoryRouter initialEntries={["/"]}>
          <TabProbe name="tabA" />
        </MemoryRouter>
        <MemoryRouter initialEntries={["/"]}>
          <TabProbe name="tabB" />
        </MemoryRouter>
      </div>
    );

    await waitFor(() => {
      expect(screen.getByLabelText("tabA-lab").textContent).toBe("MICRO");
      expect(screen.getByLabelText("tabB-lab").textContent).toBe("MICRO");
    });

    await user.click(screen.getByRole("button", { name: "tabA-choose-FP" }));

    await waitFor(() => expect(screen.getByLabelText("tabA-lab").textContent).toBe("FP"));
    await waitFor(() => expect(service.set).toHaveBeenCalledWith("nav.lastLab", "FP"), { timeout: 2000 });
    expect(screen.getByLabelText("tabB-lab").textContent).toBe("MICRO");
  });

  it("keeps the chosen laboratory for this tab when navigating back to the bare address (r2 item 6)", async () => {
    const user = userEvent.setup();
    service.getAll.mockResolvedValue({ "nav.lastLab": "MICRO" });
    render(
      <div>
        <MemoryRouter initialEntries={["/"]}>
          <TabProbe name="tab1" />
        </MemoryRouter>
        <MemoryRouter initialEntries={["/"]}>
          <TabProbe name="tab2" />
        </MemoryRouter>
      </div>
    );

    await waitFor(() => {
      expect(screen.getByLabelText("tab1-lab").textContent).toBe("MICRO");
      expect(screen.getByLabelText("tab2-lab").textContent).toBe("MICRO");
    });
    await user.click(screen.getByRole("button", { name: "tab1-choose-FP" }));
    await waitFor(() => expect(screen.getByLabelText("tab1-lab").textContent).toBe("FP"));

    // Navigating back to / (no ?lab=) keeps the chosen laboratory (FP) for this tab, while tab2 stays on MICRO.
    await user.click(screen.getByRole("button", { name: "tab1-go-root" }));
    await waitFor(() => expect(screen.getByLabelText("tab1-search").textContent).toBe(""));
    expect(screen.getByLabelText("tab1-lab").textContent).toBe("FP");
    expect(screen.getByLabelText("tab2-lab").textContent).toBe("MICRO");
  });

  it("treats empty ?lab= as absent (item 14)", async () => {
    service.getAll.mockResolvedValue({ "nav.lastLab": "FP" });
    render(
      <MemoryRouter initialEntries={["/?lab="]}>
        <TabProbe name="tab1" />
      </MemoryRouter>
    );

    await waitFor(() => expect(screen.getByLabelText("tab1-lab").textContent).toBe("FP"));
  });
});
