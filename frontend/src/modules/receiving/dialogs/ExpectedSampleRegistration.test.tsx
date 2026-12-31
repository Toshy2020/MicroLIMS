import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { erpService, type ExpectedSample } from "../../../services/erpService";
import { masterDataOptions } from "../../../services/masterDataOptions";
import { publicApiService } from "../../../services/publicApiService";
import { ExpectedSampleRegistration } from "./ExpectedSampleRegistration";

vi.mock("../../../services/erpService", () => ({ erpService: { receiveExpected: vi.fn() } }));
vi.mock("../../../services/publicApiService", () => ({ publicApiService: { activeCustomers: vi.fn() } }));
vi.mock("../../../services/masterDataOptions", () => ({
  masterDataOptions: { getCausesOfTesting: vi.fn(), getSamplers: vi.fn(), getProductionStages: vi.fn() }
}));

const expected = (mfgDate: string, expDate: string): ExpectedSample => ({
  id: 9, inspectionLotNumber: "LOT-9", itemId: 1, itemCode: "P1", itemName: "Product", batchNumber: "B-9", controlNumber: "C-9",
  mfgDate, expDate, quantity: null, unit: null, supplier: null, supplierBatch: null, sectionIds: [1]
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(publicApiService.activeCustomers).mockResolvedValue([]);
  vi.mocked(masterDataOptions.getCausesOfTesting).mockResolvedValue([{ id: 1, name: "Routine" }]);
  vi.mocked(masterDataOptions.getSamplers).mockResolvedValue([]);
  vi.mocked(masterDataOptions.getProductionStages).mockResolvedValue([]);
  vi.mocked(erpService.receiveExpected).mockResolvedValue({ id: 5, referenceNumber: "FP-1" });
});
afterEach(cleanup);

function open(sample: ExpectedSample) {
  render(
    <PinnedLightTheme>
      <ExpectedSampleRegistration expected={sample} onClose={() => {}} onSuccess={() => {}} />
    </PinnedLightTheme>
  );
}

const receive = () => screen.getByRole("button", { name: "Receive" }) as HTMLButtonElement;
const reason = () => screen.getByRole("textbox", { name: /Reason for the date correction/ });

async function fillReceipt(user: UserEvent) {
  await user.type(screen.getByRole("textbox", { name: /Sample quantity/ }), "10 g");
  await user.click(await screen.findByRole("combobox", { name: /Cause/ }));
  await user.click(await screen.findByRole("option", { name: "Routine" }));
  await user.type(screen.getByRole("combobox", { name: /Sampled by/i }), "Alice");
}

async function typeDate(user: UserEvent, label: string, ddmmyyyy: string) {
  const group = screen.getByRole("group", { name: label });
  await user.click(within(group).getByRole("spinbutton", { name: "Day" }));
  await user.keyboard(ddmmyyyy);
}

describe("Receiving an expected sample - dates from SAP [FS-ERP-004]", () => {
  it("asks for right dates and a reason when SAP's dates break the rule, and sends only what changed", async () => {
    const user = userEvent.setup();
    open(expected("2026-03-01T00:00:00Z", "2026-03-01T00:00:00Z"));
    await fillReceipt(user);
    expect(receive().disabled).toBe(true);

    await typeDate(user, "Correct expiry date", "01032028");
    expect(receive().disabled).toBe(true);
    await user.type(reason(), "Label on the drum");
    await waitFor(() => expect(receive().disabled).toBe(false));
    await user.click(receive());

    await waitFor(() => expect(erpService.receiveExpected).toHaveBeenCalledTimes(1));
    const [id, request] = vi.mocked(erpService.receiveExpected).mock.calls[0];
    expect(id).toBe(9);
    expect(request).toMatchObject({ expDate: "2028-03-01", dateCorrectionReason: "Label on the drum" });
    expect(request.mfgDate).toBeUndefined();
  }, 40000);

  it("leaves good dates as they are unless the receiver chooses to correct them", async () => {
    const user = userEvent.setup();
    open(expected("2026-03-01T00:00:00Z", "2028-03-01T00:00:00Z"));
    await fillReceipt(user);

    expect(screen.queryByRole("textbox", { name: /Reason for the date correction/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Correct dates" }));
    expect(receive().disabled).toBe(false);
    await user.click(receive());

    await waitFor(() => expect(erpService.receiveExpected).toHaveBeenCalledTimes(1));
    const request = vi.mocked(erpService.receiveExpected).mock.calls[0][1];
    expect(request).not.toHaveProperty("expDate");
    expect(request).not.toHaveProperty("dateCorrectionReason");
  }, 40000);

  it("says on the manufacturing date itself that it was emptied", async () => {
    const user = userEvent.setup();
    open(expected("2026-03-01T00:00:00Z", "2028-03-01T00:00:00Z"));
    await fillReceipt(user);
    await user.click(screen.getByRole("button", { name: "Correct dates" }));
    const group = screen.getByRole("group", { name: /manufactur/i });
    await user.click(within(group).getByRole("spinbutton", { name: "Day" }));
    await user.keyboard("{Control>}a{/Control}{Delete}");

    await user.tab();
    await waitFor(() => expect(group.closest(".MuiFormControl-root")?.textContent).toContain("Enter the date"));
    expect(group.closest(".MuiFormControl-root")?.querySelector("p.Mui-error")).not.toBeNull();
    expect(receive().disabled).toBe(true);
  }, 40000);

  it("names what is missing beside Receive and marks the field it goes to", async () => {
    const user = userEvent.setup();
    open(expected("2026-03-01T00:00:00Z", "2028-03-01T00:00:00Z"));
    await screen.findByRole("combobox", { name: /Cause/ });

    const note = screen.getByText(/^To complete:/);
    expect(note.textContent).toMatch(/quantity.*cause.*sampled/i);
    expect(receive().getAttribute("aria-describedby")).toBe(note.id);
    await user.click(screen.getByRole("button", { name: "Next missing field" }));
    const quantity = screen.getByRole("textbox", { name: /Sample quantity/ });
    expect(document.activeElement).toBe(quantity);
    expect(quantity.getAttribute("aria-invalid")).toBe("true");

    await fillReceipt(user);
    expect(screen.queryByText(/^To complete:/)).toBeNull();
    expect(receive().disabled).toBe(false);
  }, 40000);

  it("shows SAP's dates in the display format", () => {
    open(expected("2026-11-30T00:00:00Z", "2028-03-01T00:00:00Z"));

    expect((screen.getByRole("textbox", { name: "Manufacturing date" }) as HTMLInputElement).value).toBe("30 Nov 2026");
  });
});
