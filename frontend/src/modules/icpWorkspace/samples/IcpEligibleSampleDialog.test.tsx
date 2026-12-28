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
      <IcpEligibleSampleDialog open runId={1} runCode="ICP-RUN-7" onClose={vi.fn()} onAssigned={vi.fn()} />
    </PinnedLightTheme></AuthProvider></MemoryRouter>
  );
  await user.click(await screen.findByRole("checkbox", { name: /S-3/ }));
  await user.click(screen.getByRole("button", { name: /assign.*1/i }));
  const dialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Assign samples to ICP run$/ });
  expect(dialog.textContent).toContain("Recorded SampleAssignedToRun");
  expect(dialog.textContent).toContain("ICP-RUN-7");
  expect(dialog.textContent).toContain("S-3");
  expect(dialog.textContent).toContain("ICP");
  expect(dialog.textContent).not.toContain("I am assigning 1 sample(s)");
  expect(screen.getByRole("button", { name: "Sign and assign" })).toBeTruthy();
});
