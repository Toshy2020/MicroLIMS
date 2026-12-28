import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { SendForReviewDialog } from "./SendForReviewDialog";
import type { HplcSampleEntryDto } from "../types";

vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn().mockResolvedValue({ ResultRecorded: "Recorded ResultRecorded" })
}));


afterEach(cleanup);

it("shows the recorded meaning and the details of the action", async () => {
  const user = userEvent.setup();
  const entry = {
    runCode: "RUN-1",
    sstCode: "SST-1",
    sampleNumber: "S-1",
    testCode: "HPLC",
    canSubmit: true,
    sstStatus: "Passed",
    evidence: [],
    replicates: []
  } as unknown as HplcSampleEntryDto;
  render(
    <MemoryRouter><AuthProvider><PinnedLightTheme>
      <SendForReviewDialog open sampleEntry={entry} onClose={vi.fn()} onSuccess={vi.fn()} />
    </PinnedLightTheme></AuthProvider></MemoryRouter>
  );
  await user.click(screen.getByRole("button", { name: /proceed to sign/i }));
  const dialog = await screen.findByRole("dialog", { name: /^Electronic signature\s*Send sample for review$/ });
  expect(dialog.textContent).toContain("Recorded ResultRecorded");
  expect(dialog.textContent).toContain("S-1");
  expect(dialog.textContent).toContain("HPLC");
  expect(dialog.textContent).toContain("RUN-1");
  expect(dialog.textContent).toContain("SST-1 (Passed)");
  expect(dialog.textContent).not.toContain("I confirm that chromatographic replicate data");
  expect(screen.getByRole("button", { name: "Sign and submit" })).toBeTruthy();
});
