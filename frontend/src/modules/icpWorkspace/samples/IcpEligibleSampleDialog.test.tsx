import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { IcpEligibleSampleDialog } from "./IcpEligibleSampleDialog";

vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn().mockResolvedValue({ SampleAssignedToRun: "Recorded SampleAssignedToRun" })
}));

vi.mock("../services/IcpWorkspaceService", () => ({
  IcpWorkspaceService: { getEligibleTests: vi.fn().mockResolvedValue([{ testOrderId: 3, sampleNumber: "S-3", testCode: "ICP" }]) }
}));

afterEach(cleanup);

it("shows the recorded meaning and the details of the action", async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter><AuthProvider><PinnedLightTheme>
      <IcpEligibleSampleDialog open runId={1} onClose={vi.fn()} onAssigned={vi.fn()} />
    </PinnedLightTheme></AuthProvider></MemoryRouter>
  );
  await user.click(await screen.findByRole("checkbox", { name: /S-3/ }));
  await user.click(screen.getByRole("button", { name: /assign.*1/i }));
  expect((await screen.findByText("Recorded SampleAssignedToRun")).closest('[role="alert"]')).toBeTruthy();
  expect(screen.getByText("I am assigning 1 sample(s) to this ICP run.").closest('[role="alert"]')).toBeNull();
});
