import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { identificationService } from "../../services/identificationService";
import { IdentificationRequirements } from "./IdentificationRequirements";
import { OpenIdentificationsPage } from "./OpenIdentificationsPage";

vi.mock("../../services/identificationService", () => ({
  identificationService: { getRequirements: vi.fn(), listOpen: vi.fn() }
}));

const row = { sampleId: 7, testOrderId: 8, source: "EmRoom", sourceRef: 9, requiredCount: 1, identifiedCount: 0 };
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <PinnedLightTheme><MemoryRouter>{children}</MemoryRouter></PinnedLightTheme>
);

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it("announces open sample work and cancels the read on unmount", async () => {
  const read = vi.mocked(identificationService.getRequirements);
  read.mockResolvedValueOnce([row]);
  const view = render(<IdentificationRequirements sampleId={7} revision={0} />, { wrapper });
  expect(screen.getByLabelText("Loading identification requirements")).toBeTruthy();
  expect(await screen.findByText("1 open identification item. Sample approval is handled independently.")).toBeTruthy();
  view.unmount();
  expect(read.mock.calls[0][1]?.aborted).toBe(true);
});

it("retries a failed laboratory register and displays the returned source", async () => {
  const user = userEvent.setup();
  const list = vi.mocked(identificationService.listOpen);
  list.mockRejectedValueOnce(new Error("Unavailable")).mockResolvedValueOnce({ items: [row], totalCount: 1 });
  render(<OpenIdentificationsPage />, { wrapper });
  expect(await screen.findByRole("alert")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Environmental monitoring room")).toBeTruthy();
  expect(list.mock.calls.map(([page, pageSize]) => [page, pageSize])).toEqual([[1, 25], [1, 25]]);
});

it("shows the empty laboratory register", async () => {
  vi.mocked(identificationService.listOpen).mockResolvedValueOnce({ items: [], totalCount: 0 });
  render(<OpenIdentificationsPage />, { wrapper });
  expect(await screen.findByText("No open identification items")).toBeTruthy();
});
