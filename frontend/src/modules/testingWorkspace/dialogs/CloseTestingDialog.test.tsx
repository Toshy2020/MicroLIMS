import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { CloseTestingDialog } from "./CloseTestingDialog";

vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn().mockResolvedValue({ TestingClosed: "Recorded TestingClosed" })
}));


afterEach(cleanup);

it("shows the recorded meaning and the details of the action", async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter><AuthProvider><PinnedLightTheme>
      <CloseTestingDialog open sampleId={31} sampleReference="S-31" sampleName="Item X" sectionId={4} sectionName="Microbiology" rejectingLabName="Chemistry" onClose={vi.fn()} onSuccess={vi.fn()} />
    </PinnedLightTheme></AuthProvider></MemoryRouter>
  );
  await user.click(screen.getByRole("button", { name: "Sign & Close" }));
  const sig = within(await screen.findByRole("dialog", { name: /Electronic signature/ }));
  expect(await sig.findByText("Recorded TestingClosed")).toBeTruthy();
  expect(sig.queryByText("I am closing this laboratory's testing; it will not be resumed on this sample.")).toBeNull();
  expect(sig.getByText("S-31")).toBeTruthy();
  expect(sig.getByText("Item X")).toBeTruthy();
  expect(sig.getByText("Microbiology")).toBeTruthy();
  expect(sig.getByText("Sample rejected by Chemistry")).toBeTruthy();
  expect(sig.getByText(/It cannot be resumed/)).toBeTruthy();
  expect(sig.getByRole("button", { name: "Sign and close" })).toBeTruthy();
});
