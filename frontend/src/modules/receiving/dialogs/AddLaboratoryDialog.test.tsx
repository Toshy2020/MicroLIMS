import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../../contexts/AuthContext";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { AddLaboratoryDialog } from "./AddLaboratoryDialog";
import type { SampleRecord } from "../types/receivingTypes";

vi.mock("../../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn().mockResolvedValue({ LaboratoryAdded: "Recorded LaboratoryAdded", ErpCorrectionApproved: "Recorded ErpCorrectionApproved" })
}));

vi.mock("../services/ReceiveService", () => ({
  ReceiveService: {
    receiptLabs: vi.fn().mockResolvedValue([{ sectionId: 9, sectionName: "Chemistry", testCount: 1 }]),
    addLaboratory: vi.fn().mockRejectedValue({ response: { data: { errorDetails: [{ code: "Erp.CorrectionApprovalRequired" }] } } })
  }
}));

afterEach(cleanup);

it("shows the recorded meaning and the details of the action", async () => {
  const user = userEvent.setup();
  const sample = { sampleId: 1, itemId: 3, referenceNumber: "S-1", assignedTests: [], category: "RawMaterial" } as unknown as SampleRecord;
  render(
    <MemoryRouter><AuthProvider><PinnedLightTheme>
      <AddLaboratoryDialog open sample={sample} onClose={vi.fn()} onSuccess={vi.fn()} />
    </PinnedLightTheme></AuthProvider></MemoryRouter>
  );
  await user.click(await screen.findByRole("combobox"));
  await user.click(screen.getByRole("option", { name: /Chemistry/ }));
  await user.type(screen.getByRole("textbox"), "Additional testing");
  await user.click(screen.getByRole("button", { name: /sign & add/i }));
  expect((await screen.findByText("Recorded LaboratoryAdded")).closest('[role="alert"]')).toBeTruthy();
  expect(screen.getByText("I add this laboratory to the sample; it creates that lab's test orders.").closest('[role="alert"]')).toBeNull();
  await user.type(screen.getByLabelText(/Password/), "first-password");
  await user.click(screen.getByRole("button", { name: "Sign" }));
  expect((await screen.findByText("Recorded ErpCorrectionApproved")).closest('[role="alert"]')).toBeTruthy();
  // The sentence is said once, from the server.
  expect(screen.queryByText("I approve this change to the ERP-linked sample after its final decision.")).toBeNull();
  const approval = within(screen.getByRole("dialog", { name: "QA correction approval" }));
  expect(approval.getByText("S-1")).toBeTruthy();
  expect(approval.getByText("Add laboratory Chemistry")).toBeTruthy();
});
