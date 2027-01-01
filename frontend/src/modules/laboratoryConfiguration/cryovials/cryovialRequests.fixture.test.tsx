// Request fixtures of the Cryovials page: what each control sends. Written
// against the page before batch 5b.
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changeDateField } from "../../../components/DateField.testUtils";
import { PERMISSIONS } from "../../../routes/routes";
import { apiClient } from "../../../services/apiClient";
import { installAdapter, originalAdapter, renderAt, signInWith, writes } from "../requestFixtureSupport";
import { CryovialsPage } from "./CryovialsPage";

const BATCH = {
  id: 1,
  version: 3,
  code: "CV-001",
  materialId: 10,
  material: { id: 10, materialName: "E. coli discs", batchNumber: "B-100" },
  organismId: 20,
  organism: { id: 20, scientificName: "Escherichia coli", atccNumber: "8739" },
  organismNameSnapshot: "Escherichia coli",
  manufacturerName: "Thermo",
  expiryDate: "2099-01-01T00:00:00Z",
  isExpired: false,
  numberOfVialsPrepared: 10,
  vialsRemaining: 6,
  storageCondition: "Deep Freezer, Thermo (DF-02)",
  physicalCheckConfirmed: true,
  preparedAt: "2026-10-01T08:00:00Z",
  preparedByUserId: 5,
  preparedByName: "Jane Doe",
  approvalStatus: "Approved",
  isDestroyed: false
};
const PENDING = { ...BATCH, id: 2, version: 4, code: "CV-002", approvalStatus: "PendingReview" };

const MATERIAL = {
  id: 410,
  materialName: "E. coli disk",
  batchNumber: "LD-410",
  quantityRemaining: 5,
  unit: "Disk",
  status: "InStock",
  organism: { id: 20, scientificName: "Escherichia coli" }
};
const FREEZER = { id: 50, code: "DF-02", instrumentType: "Deep Freezer", manufacturerName: "Thermo", location: "Cold Room", status: "InService" };
const INCUBATOR = { id: 61, name: "Incubator 1", code: "INC-01" };
const MEDIA = { id: 100, lotNumber: "TSA-100", material: { materialName: "TSA" } };

const respond = (url: string, method: string) => {
  if (method === "get") {
    if (url === "/cryovials") return [BATCH, PENDING];
    if (url === "/inventory/materials") return [MATERIAL];
    if (url === "/media/released") return [MEDIA];
    if (url === "/masterdata/equipment") return [INCUBATOR];
    if (url === "/inventory/equipment") return [FREEZER];
    if (url === "/signature-meanings") return { Approved: "I approve this record.", "Rejected:Cryovial": "I reject this batch.", CryovialBatchWithdrawn: "I withdraw this cryovial batch from use." };
    if (url === "/health") return undefined;
    return [];
  }
  if (url === "/cryovials/prepare") return { id: 3, code: "CV-003", organismNameSnapshot: "Escherichia coli" };
  return {};
};

beforeEach(() => signInWith([PERMISSIONS.CRYOVIALS_MANAGE, PERMISSIONS.CRYOVIALS_APPROVE]));
afterEach(() => {
  cleanup();
  localStorage.clear();
  apiClient.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
});

async function open(url = "/") {
  const captured = installAdapter(respond);
  const user = userEvent.setup();
  renderAt(<CryovialsPage />, url);
  await screen.findByText("CV-001");
  return { captured, user };
}

async function act(user: ReturnType<typeof userEvent.setup>, id: number, action: string) {
  // The menu is named by the batch code.
  await user.click(screen.getByRole("button", { name: `Row actions for CV-00${id}` }));
  await user.click(screen.getByRole("menuitem", { name: action }));
  return screen.findByRole("dialog");
}

const sent = async (captured: ReturnType<typeof installAdapter>) => {
  await waitFor(() => expect(writes(captured)).toHaveLength(1));
  return writes(captured)[0];
};

describe("cryovial request fixtures", () => {
  it("loads the register", async () => {
    const { captured } = await open();
    const list = captured.filter((r) => r.url === "/cryovials");
    expect(list.length).toBeGreaterThan(0);
    expect(list[0]).toMatchObject({ method: "get", params: undefined });
    expect(writes(captured)).toHaveLength(0);
  });

  it.each([
    ["Approve batch", "Sign and approve", true],
    ["Reject batch", "Sign and reject", false]
  ])("%s sends the decision, password and comment", async (action, confirm, approved) => {
    const { captured, user } = await open();
    const dialog = await act(user, 2, action);
    await within(dialog).findByText(/I (approve|reject) this/);
    await user.type(within(dialog).getByLabelText(/Comment/i), "Looks good");
    await user.type(within(dialog).getByLabelText(/Password/), "pw-123");
    await user.click(within(dialog).getByRole("button", { name: confirm }));
    expect(await sent(captured)).toStrictEqual({
      method: "post",
      url: "/cryovials/2/approve",
      params: undefined,
      ifMatch: '"4"',
      body: { approved, password: "pw-123", comment: "Looks good" }
    });
  });

  it("Thaw vial sends the reason", async () => {
    const { captured, user } = await open();
    const dialog = await act(user, 1, "Thaw vial");
    await user.type(within(dialog).getByLabelText("Enter reason for thawing this cryovial"), "GPT media check");
    await user.click(within(dialog).getByRole("button", { name: "Confirm Thaw" }));
    expect(await sent(captured)).toStrictEqual({
      method: "post",
      url: "/cryovials/1/thaw",
      params: undefined,
      ifMatch: '"3"',
      body: { notes: "GPT media check" }
    });
  });

  it("Destroy sends the reason and the password of its signature", async () => {
    const { captured, user } = await open();
    const dialog = await act(user, 1, "Destroy (decommission batch)");
    await user.type(within(dialog).getByRole("textbox", { name: /Reason for destruction/ }), "  Contaminated batch  ");
    await within(dialog).findByText("I withdraw this cryovial batch from use.");
    await user.type(within(dialog).getByLabelText(/^Password/), "pw-123");
    await user.click(within(dialog).getByRole("button", { name: "Confirm Destruction" }));
    expect(await sent(captured)).toStrictEqual({
      method: "post",
      url: "/cryovials/1/destroy",
      params: undefined,
      ifMatch: '"3"',
      body: { reason: "Contaminated batch", password: "pw-123" }
    });
  });

  it("Change storage location sends equipment, area and reason", async () => {
    const { captured, user } = await open();
    const dialog = await act(user, 1, "Change storage location");
    await user.click(within(dialog).getByRole("button", { name: "Other area" }));
    await user.type(within(dialog).getByLabelText(/Storage area/i), "Cryo Room B");
    await user.type(within(dialog).getByLabelText(/Reason for move/i), "Freezer maintenance");
    await user.click(within(dialog).getByRole("button", { name: "Move" }));
    expect(await sent(captured)).toStrictEqual({
      method: "post",
      url: "/cryovials/1/move-storage",
      params: undefined,
      ifMatch: '"3"',
      body: { equipmentId: null, locationText: "Cryo Room B", reason: "Freezer maintenance" }
    });
  });

  it("the Approved tab's Thaw sends the reason", async () => {
    const captured = installAdapter(respond);
    const user = userEvent.setup();
    renderAt(<CryovialsPage />, "/?tab=approved");
    await user.click(await screen.findByRole("button", { name: /Thaw/ }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Enter reason for thawing this cryovial"), "GPT media check");
    await user.click(within(dialog).getByRole("button", { name: "Confirm Thaw" }));
    expect(await sent(captured)).toStrictEqual({
      method: "post",
      url: "/cryovials/1/thaw",
      params: undefined,
      ifMatch: '"3"',
      body: { notes: "GPT media check" }
    });
  });

  it("Prepare loads its four lists and sends the batch", async () => {
    const { captured, user } = await open();
    await user.click(screen.getByRole("button", { name: /Prepare (Cryovial|vial) [Bb]atch/ }));
    const dialog = await screen.findByRole("dialog");
    const inDialog = within(dialog);

    await waitFor(() => {
      for (const url of ["/inventory/materials", "/media/released", "/masterdata/equipment", "/inventory/equipment"]) {
        expect(captured.some((r) => r.url === url)).toBe(true);
      }
    });
    expect(captured.find((r) => r.url === "/inventory/materials")?.params).toStrictEqual({ type: "LyophilizedMicroorganism" });
    expect(captured.find((r) => r.url === "/masterdata/equipment")?.params).toStrictEqual({ type: "Incubator" });

    const pick = async (combo: HTMLElement, option: RegExp) => {
      await user.click(combo);
      await user.click(await screen.findByRole("option", { name: option }));
    };
    await pick(inDialog.getByRole("combobox", { name: /Lyophilized Microorganism Stock/ }), /E\. coli disk/);
    await user.type(inDialog.getByRole("spinbutton", { name: /Vials Prepared/ }), "15");
    await user.type(inDialog.getByRole("spinbutton", { name: /Discs Used/ }), "1");
    changeDateField(/Expiry Date/, "2099-06-30");
    const storage = inDialog.getByRole("combobox", { name: /Storage Equipment/ });
    await waitFor(() => expect(storage.getAttribute("aria-disabled")).not.toBe("true"));
    await pick(storage, /DF-02/);
    await user.click(inDialog.getByRole("checkbox", { name: /I confirm the physical/ }));
    const [media, incubator] = within(inDialog.getByRole("table")).getAllByRole("combobox");
    await pick(media, /TSA-100/);
    await pick(incubator, /INC-01/);
    changeDateField("Row 1 incubation start", "2026-12-28");
    changeDateField("Row 1 incubation end", "2026-12-29");
    await user.click(inDialog.getByRole("button", { name: "Save Batch" }));

    expect(await sent(captured)).toStrictEqual({
      method: "post",
      url: "/cryovials/prepare",
      params: undefined,
      ifMatch: undefined,
      body: {
        materialId: 410,
        numberOfVialsPrepared: 15,
        expiryDate: "2099-06-30",
        storageCondition: "Deep Freezer, Thermo (DF-02)",
        physicalCheckConfirmed: true,
        physicalCheckText: "",
        discsUsed: 1,
        panel: [{ mediaId: 100, incubatorEquipmentId: 61, incubationStart: "2026-12-28", incubationEnd: "2026-12-29", observationText: "" }]
      }
    });
  }, 20000);
});
