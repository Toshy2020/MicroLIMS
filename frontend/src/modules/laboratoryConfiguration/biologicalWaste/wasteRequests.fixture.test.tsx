// Request fixtures of Biological Waste Destruction. Written against the page
// before batch 5b.
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PERMISSIONS } from "../../../routes/routes";
import { apiClient } from "../../../services/apiClient";
import { installAdapter, originalAdapter, renderAt, signInWith, writes } from "../requestFixtureSupport";
import { BiologicalWasteDestructionPage } from "./BiologicalWasteDestructionPage";

const RECORD = {
  id: 1,
  reference: "BWD-0001",
  autoclaveName: "Autoclave Alpha",
  autoclaveCode: "AC-01",
  programCode: "P02",
  programName: "Decontamination",
  loadType: "Waste",
  temperature: 121,
  cycleTimeMinutes: 30,
  cycleNumber: "411",
  cycleStartedAt: "2026-12-20T08:00:00Z",
  notes: null,
  recordedByName: "Alice",
  signedByName: "Alice",
  signedByRole: "Analyst",
  signedAt: "2026-12-20T09:00:00Z",
  cryovialItemCount: 1,
  otherItemCount: 0,
  items: [{ id: 1, itemType: "ThawedVial", description: "CV-104", quantity: 1, unit: "vial" }]
};
const ELIGIBLE = {
  thawedVials: [
    {
      thawEventId: 301,
      cryovialId: 9,
      cryovialCode: "CV-104",
      organismName: "E. coli",
      thawedAt: "2026-12-18T10:00:00Z",
      thawedByName: "Alice",
      eligibleBecause: "Thawed over 24 h ago",
      usedInMediaLots: []
    }
  ],
  withdrawnBatches: []
};
const AUTOCLAVE = { id: 41, name: "Autoclave Alpha", code: "AC-01" };
const PROGRAM = { id: 502, programCode: "P02", programName: "Decontamination", loadType: "Waste", temperature: 121, cycleTimeMinutes: 30 };

const respond = (url: string, method: string) => {
  if (method === "get") {
    if (url === "/biological-waste-destructions") return [RECORD];
    if (url === "/biological-waste-destructions/eligible") return ELIGIBLE;
    if (url === "/masterdata/equipment") return [AUTOCLAVE];
    if (url === "/masterdata/equipment/41/autoclave-programs") return [PROGRAM];
    if (url === "/signature-meanings") return { BiologicalWasteDestroyed: "I confirm the waste was destroyed." };
    return [];
  }
  return { ...RECORD, id: 2, reference: "BWD-0002" };
};

beforeEach(() => signInWith([PERMISSIONS.CRYOVIALS_MANAGE], "Analyst"));
afterEach(() => {
  cleanup();
  localStorage.clear();
  apiClient.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
});

describe("biological waste request fixtures", () => {
  it("loads the records and the vials awaiting destruction", async () => {
    const captured = installAdapter(respond);
    renderAt(<BiologicalWasteDestructionPage />);
    await screen.findByText("BWD-0001");
    expect(captured.some((r) => r.url === "/biological-waste-destructions")).toBe(true);
    expect(captured.some((r) => r.url === "/biological-waste-destructions/eligible")).toBe(true);
    expect(writes(captured)).toHaveLength(0);
  });

  it("sign and record sends the cycle, the items and the password", async () => {
    const captured = installAdapter(respond);
    const user = userEvent.setup();
    renderAt(<BiologicalWasteDestructionPage />);
    await screen.findByText("BWD-0001");
    await user.click(screen.getByRole("button", { name: "Record destruction cycle" }));
    const dialog = await screen.findByRole("dialog");
    const inDialog = within(dialog);

    await user.click(await inDialog.findByRole("checkbox", { name: /Destroy CV-104/ }));
    const [autoclave] = inDialog.getAllByRole("combobox");
    await user.click(autoclave);
    await user.click(await screen.findByRole("option", { name: /Autoclave Alpha/ }));
    const program = inDialog.getAllByRole("combobox")[1];
    await waitFor(() => expect(program.getAttribute("aria-disabled")).not.toBe("true"));
    await user.click(program);
    await user.click(await screen.findByRole("option", { name: /P02/ }));
    await user.type(inDialog.getByRole("textbox", { name: /Cycle number/ }), "412");
    await user.click(inDialog.getByRole("button", { name: /Sign & record/ }));

    const signature = await screen.findByRole("dialog", { name: /Electronic signature/ });
    await within(signature).findByText("I confirm the waste was destroyed.");
    await user.type(within(signature).getByLabelText(/Password/), "pw-123");
    await user.click(within(signature).getByRole("button", { name: "Sign and record" }));

    await waitFor(() => expect(writes(captured)).toHaveLength(1));
    const post = writes(captured)[0];
    expect(post).toMatchObject({ method: "post", url: "/biological-waste-destructions", params: undefined, ifMatch: undefined });
    const body = post.body as Record<string, unknown>;
    expect(body).toStrictEqual({
      autoclaveEquipmentId: 41,
      autoclaveProgramId: 502,
      cycleNumber: "412",
      cycleStartedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:00\.000Z$/),
      thawEventIds: [301],
      withdrawnCryovialIds: [],
      otherItems: [],
      notes: null,
      password: "pw-123"
    });
  }, 20000);
});
