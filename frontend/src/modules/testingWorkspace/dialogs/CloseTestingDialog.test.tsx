import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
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
      <CloseTestingDialog open sampleId={31} sectionId={4} rejectingLabName="Chemistry" onClose={vi.fn()} onSuccess={vi.fn()} />
    </PinnedLightTheme></AuthProvider></MemoryRouter>
  );
  await user.click(screen.getByRole("button", { name: "Sign & Close" }));
  expect((await screen.findByText("Recorded TestingClosed")).closest('[role="alert"]')).toBeTruthy();
  expect(screen.getByText("I am closing this laboratory's testing; it will not be resumed on this sample.").closest('[role="alert"]')).toBeNull();
});
