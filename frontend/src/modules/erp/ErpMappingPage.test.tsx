import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosError } from "axios";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { erpService } from "../../services/erpService";
import { ErpMappingPage } from "./ErpMappingPage";

vi.mock("../../services/erpService", () => ({
  erpService: { mappings: vi.fn(), saveMapping: vi.fn() },
}));
afterEach(() => { cleanup(); localStorage.clear(); vi.resetAllMocks(); });

it("sends the loaded row version and keeps the edit open on a stale save", async () => {
  const user = userEvent.setup();
  const mapping = { id: 4, version: 123, decision: "Approved", sapCode: "A", isActive: true };
  vi.mocked(erpService.mappings).mockResolvedValue({ plants: [], categories: [], decisions: [mapping], characteristics: [] });
  vi.mocked(erpService.saveMapping).mockRejectedValueOnce(Object.assign(new AxiosError("stale"), { response: { status: 409 } }));
  render(<PinnedLightTheme><MemoryRouter><ErpMappingPage /></MemoryRouter></PinnedLightTheme>);
  await user.click(await screen.findByRole("button", { name: "Row actions for 4" }));
  await user.click(screen.getByRole("menuitem", { name: "Edit" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Usage decision mappings" }));
  const code = dialog.getByRole("textbox", { name: /SAP code/ });
  await user.clear(code);
  await user.type(code, "ACCEPT");
  await user.click(dialog.getByRole("button", { name: "Save" }));
  expect((await dialog.findByRole("alert")).textContent).toContain("This mapping changed");
  await waitFor(() => expect(erpService.saveMapping).toHaveBeenCalledWith(
    "decisions", { decision: "Approved", sapCode: "ACCEPT" }, expect.objectContaining({ id: 4, version: 123 }),
  ));
});
