import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { SelectRetestTestsDialog } from "./SelectRetestTestsDialog";
import type { SampleRecord } from "../types/receivingTypes";

vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn().mockResolvedValue({ TestsSelected: "Recorded TestsSelected" })
}));

vi.mock("../services/ReceiveService", () => ({
  ReceiveService: {
    getTestSelection: vi.fn().mockResolvedValue([{ testCode: "PH", sectionName: "Chemistry", canSelect: true }])
  }
}));

afterEach(cleanup);

it("shows the recorded meaning and the details of the action", async () => {
  const user = userEvent.setup();
  const sample = { sampleId: 1, itemId: 3, referenceNumber: "S-1", assignedTests: [], category: "RawMaterial" } as unknown as SampleRecord;
  render(
    <MemoryRouter><AuthProvider><PinnedLightTheme>
      <SelectRetestTestsDialog open sample={sample} canSelect onClose={vi.fn()} onSuccess={vi.fn()} />
    </PinnedLightTheme></AuthProvider></MemoryRouter>
  );
  await user.click(await screen.findByRole("checkbox", { name: /PH/ }));
  await user.click(screen.getByRole("button", { name: /sign.*select/i }));
  expect((await screen.findByText("Recorded TestsSelected")).closest('[role="alert"]')).toBeTruthy();
  expect(screen.getByText("I choose these tests for this periodic retest.").closest('[role="alert"]')).toBeNull();
});
