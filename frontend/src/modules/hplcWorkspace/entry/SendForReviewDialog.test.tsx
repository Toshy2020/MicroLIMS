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
  const entry = { sampleNumber: "S-1", testCode: "HPLC", canSubmit: true, sstStatus: "Passed", evidence: [], replicates: [] } as unknown as HplcSampleEntryDto;
  render(
    <MemoryRouter><AuthProvider><PinnedLightTheme>
      <SendForReviewDialog open sampleEntry={entry} onClose={vi.fn()} onSuccess={vi.fn()} />
    </PinnedLightTheme></AuthProvider></MemoryRouter>
  );
  await user.click(screen.getByRole("button", { name: /proceed to sign/i }));
  expect((await screen.findByText("Recorded ResultRecorded")).closest('[role="alert"]')).toBeTruthy();
  expect(screen.getByText("I confirm that chromatographic replicate data and evidence for sample S-1 (HPLC) are complete, accurate, and ready for review.").closest('[role="alert"]')).toBeNull();
});
