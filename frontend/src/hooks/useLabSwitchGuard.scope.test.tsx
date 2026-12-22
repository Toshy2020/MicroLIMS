import { describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider, useLocation, useSearchParams } from "react-router-dom";
import { useLabSwitchGuard } from "./useLabSwitchGuard";

function GuardHarness({ dialogOpen, dialogDirty }: { dialogOpen: boolean; dialogDirty: boolean }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const raw = searchParams.get("lab")?.trim() ?? "";
  const requestedLab = raw.length > 0 ? raw.toUpperCase() : null;
  const onClose = vi.fn();

  const guard = useLabSwitchGuard({
    requestedLab,
    dialogOpen,
    dialogDirty,
    onCloseDialog: onClose,
    setSearchParams
  });

  return (
    <div>
      <output aria-label="committed-lab">{guard.effectiveRequestedLab ?? ""}</output>
      <output aria-label="location-search">{location.search}</output>
      {guard.confirmDiscardOpen && (
        <div role="alertdialog" aria-label="Discard changes">
          <button type="button" onClick={guard.cancelSwitch}>Cancel</button>
          <button type="button" onClick={guard.confirmSwitch}>Discard</button>
        </div>
      )}
    </div>
  );
}

describe("useLabSwitchGuard cancel restoration (r2 item 9)", () => {
  it("restores the full previous address (filters, sort, page) on Cancel without prompting twice", async () => {
    const user = userEvent.setup();
    const router = createMemoryRouter(
      [{ path: "/", element: <GuardHarness dialogOpen dialogDirty /> }],
      { initialEntries: ["/?lab=MICRO&q=abc&sort=code&page=2"] }
    );
    render(<RouterProvider router={router} />);

    expect(screen.getByLabelText("location-search").textContent).toBe("?lab=MICRO&q=abc&sort=code&page=2");

    await act(async () => {
      await router.navigate("/?lab=FP");
    });

    expect(await screen.findByRole("alertdialog", { name: "Discard changes" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(screen.getByLabelText("location-search").textContent).toBe("?lab=MICRO&q=abc&sort=code&page=2");
    });

    // Confirm prompt does not re-open on subsequent renders
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByLabelText("committed-lab").textContent).toBe("MICRO");
  });
});
