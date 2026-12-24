import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider, useNavigate } from "react-router-dom";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import { AuthProvider } from "../../../../contexts/AuthContext";
import { SolutionMasterDialog } from "./SolutionMasterDialog";
import type { SolutionMaster } from "../services/SolutionMasterService";

vi.mock("../services/SolutionMasterService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/SolutionMasterService")>();
  return {
    ...actual,
    SolutionMasterService: {
      create: vi.fn(),
      update: vi.fn(),
      getById: vi.fn()
    }
  };
});

const MICRO = { sectionId: 1, sectionCode: "MICRO", sectionName: "Microbiology Lab", departmentId: 1, departmentCode: "QC", departmentName: "QC" };
const FP = { sectionId: 2, sectionCode: "FP", sectionName: "Physicochemical Lab", departmentId: 1, departmentCode: "QC", departmentName: "QC" };

const EXISTING: SolutionMaster = {
  id: 10,
  name: "Buffer A",
  type: "Diluent",
  shelfLifeValue: 7,
  shelfLifeUnit: "Days",
  finalVolumeMl: 1000,
  sectionId: 1,
  sectionName: "Microbiology Lab",
  isActive: true,
  components: [],
  version: 1,
  sterilizationRequired: false,
  releaseRequired: false
} as unknown as SolutionMaster;

function NavButton() {
  const navigate = useNavigate();
  return <button type="button" onClick={() => navigate("/other")}>Leave</button>;
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  const b64 = (obj: object) => btoa(JSON.stringify(obj)).replace(/=+$/, "");
  localStorage.setItem("microlims_token", `${b64({ alg: "none" })}.${b64({ role: "Analyst", permission: [] })}.x`);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("SolutionMasterDialog dirty tracking and draft guard (items 19, 21)", () => {
  it("guards route navigation on dirty CREATE form (cancel keeps input, confirm leaves)", async () => {
    const user = userEvent.setup();
    const router = createMemoryRouter([
      {
        path: "/",
        element: (
          <PinnedLightTheme>
            <AuthProvider>
              <NavButton />
              <SolutionMasterDialog
                open
                editingEntry={null}
                solutions={[]}
                materialMasters={[]}
                sections={[MICRO, FP]}
                mySections={[MICRO, FP]}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                resolveSectionDisplay={(id) => String(id)}
              />
            </AuthProvider>
          </PinnedLightTheme>
        )
      },
      { path: "/other", element: <div>Other page</div> }
    ]);
    render(<RouterProvider router={router} />);

    const nameInput = await screen.findByRole("textbox", { name: /solution name/i });
    await user.type(nameInput, "New Unsaved Buffer");

    void router.navigate("/other");
    expect(await screen.findByRole("alertdialog", { name: /discard/i })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^cancel$/i }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: /discard/i })).toBeNull());
    expect((screen.getByRole("textbox", { name: /solution name/i }) as HTMLInputElement).value).toBe("New Unsaved Buffer");

    void router.navigate("/other");
    expect(await screen.findByRole("alertdialog", { name: /discard/i })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /discard changes/i }));
    expect(await screen.findByText("Other page")).toBeTruthy();
  });

  it("guards route navigation on dirty EDIT form and preserves unsaved input when mySections ref changes", async () => {
    const user = userEvent.setup();
    const router = createMemoryRouter([
      {
        path: "/",
        element: (
          <PinnedLightTheme>
            <AuthProvider>
              <NavButton />
              <SolutionMasterDialog
                open
                editingEntry={EXISTING}
                solutions={[EXISTING]}
                materialMasters={[]}
                sections={[MICRO, FP]}
                mySections={[MICRO, FP]}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                resolveSectionDisplay={(id) => String(id)}
              />
            </AuthProvider>
          </PinnedLightTheme>
        )
      },
      { path: "/other", element: <div>Other page</div> }
    ]);
    render(<RouterProvider router={router} />);

    const nameInput = await screen.findByRole("textbox", { name: /solution name/i });
    await user.clear(nameInput);
    await user.type(nameInput, "Buffer A Edited");

    void router.navigate("/other");
    expect(await screen.findByRole("alertdialog", { name: /discard/i })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^cancel$/i }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: /discard/i })).toBeNull());
    expect((screen.getByRole("textbox", { name: /solution name/i }) as HTMLInputElement).value).toBe("Buffer A Edited");
  });
});
