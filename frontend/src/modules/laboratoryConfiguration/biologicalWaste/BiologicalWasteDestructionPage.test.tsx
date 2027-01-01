// Biological waste destruction: the register, its failures and the recording window.
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changeDateField } from "../../../components/DateField.testUtils";
import { PERMISSIONS } from "../../../routes/routes";
import { apiClient } from "../../../services/apiClient";
import { formatDateTimeWithTimeZone } from "../../../utils/formatDate";
import { rawKeys, usePhoneWidth } from "../rawKeys.testSupport";
import { installAdapter, originalAdapter, Refusal, renderAt, signInWith, writes, type Captured } from "../requestFixtureSupport";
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
  signedByName: "Alice Smith",
  signedByRole: "Analyst",
  signedAt: "2026-12-20T09:00:00Z",
  cryovialItemCount: 1,
  otherItemCount: 0,
  items: [{ id: 1, itemType: "ThawedVial", description: "CV-104", quantity: 1, unit: "vial" }]
};
const ELIGIBLE = {
  thawedVials: [
    { thawEventId: 301, cryovialId: 9, cryovialCode: "CV-104", organismName: "E. coli", thawedAt: "2026-12-18T10:00:00Z", thawedByName: "Alice", eligibleBecause: "Thawed over 24 h ago", usedInMediaLots: [] }
  ],
  withdrawnBatches: []
};

interface Server {
  records?: () => unknown;
  eligible?: () => unknown;
  write?: (request: Captured) => unknown;
}

function serve({ records = () => [RECORD], eligible = () => ELIGIBLE, write = () => RECORD }: Server = {}) {
  return installAdapter((url, method, request) => {
    if (method !== "get") return write(request);
    if (url === "/biological-waste-destructions") return records();
    if (url === "/biological-waste-destructions/eligible") return eligible();
    if (url === "/masterdata/equipment") return [{ id: 41, name: "Autoclave Alpha", code: "AC-01" }];
    if (url === "/masterdata/equipment/41/autoclave-programs") {
      return [{ id: 502, programCode: "P02", programName: "Decontamination", loadType: "Waste", temperature: 121, cycleTimeMinutes: 30 }];
    }
    if (url === "/signature-meanings") return { BiologicalWasteDestroyed: "I confirm the waste was destroyed." };
    return [];
  });
}

async function open() {
  signInWith([PERMISSIONS.CRYOVIALS_MANAGE], "Analyst");
  const user = userEvent.setup();
  renderAt(<BiologicalWasteDestructionPage />);
  return user;
}

async function fillCycle(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Record destruction cycle" }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.click(await dialog.findByRole("checkbox", { name: /Destroy CV-104/ }));
  await user.click(dialog.getAllByRole("combobox")[0]);
  await user.click(await screen.findByRole("option", { name: /Autoclave Alpha/ }));
  await waitFor(() => expect(dialog.getAllByRole("combobox")[1].getAttribute("aria-disabled")).not.toBe("true"));
  await user.click(dialog.getAllByRole("combobox")[1]);
  await user.click(await screen.findByRole("option", { name: /P02/ }));
  await user.type(dialog.getByRole("textbox", { name: /Cycle number/ }), "412");
  return dialog;
}

async function sign(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /Sign & record/ }));
  const signature = await screen.findByRole("dialog", { name: /Electronic signature/ });
  await within(signature).findByText("I confirm the waste was destroyed.");
  await user.type(within(signature).getByLabelText(/Password/), "pw-123");
  await user.click(within(signature).getByRole("button", { name: "Sign and record" }));
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllEnvs();
  apiClient.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
});

describe("destruction register", () => {
  it("searches the records and opens the detail with signer, role and time with zone", async () => {
    serve({ records: () => [RECORD, { ...RECORD, id: 2, reference: "BWD-0002", signedByName: "Bob" }] });
    const user = await open();
    await screen.findByText("BWD-0002");
    await user.type(screen.getByRole("textbox", { name: /Search reference/ }), "alice");
    await waitFor(() => expect(screen.queryByText("BWD-0002")).toBeNull());

    await user.click(screen.getByRole("button", { name: "BWD-0001" }));
    const detail = await screen.findByRole("dialog");
    expect(detail.textContent).toContain("Alice Smith (Analyst)");
    expect(detail.textContent).toContain(formatDateTimeWithTimeZone(RECORD.signedAt));
    expect(rawKeys(["biologicalWaste", "register"])).toEqual([]);
  });

  it("a failed list of records is a failure with Retry, never 'none recorded'", async () => {
    let fail = true;
    serve({ records: () => (fail ? new Refusal(500, "Database is down.") : [RECORD]) });
    const user = await open();
    await screen.findByText("Database is down.");
    expect(screen.queryByText(/No destruction cycles/)).toBeNull();
    fail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("BWD-0001");
  });

  it("a failed check of the waiting vials is shown, not silent", async () => {
    serve({ eligible: () => new Refusal(500, "no") });
    await open();
    await screen.findByText("BWD-0001");
    expect((await screen.findByRole("alert")).textContent).toMatch(/Could not check whether any vials are waiting/);
  });

  it("on a phone the records are cards", async () => {
    const restore = usePhoneWidth();
    try {
      serve();
      await open();
      await screen.findByText("BWD-0001");
      expect(screen.queryByRole("table")).toBeNull();
    } finally {
      restore();
    }
  });
});

describe("recording a cycle", () => {
  it("R10: a chosen vial that a later reading no longer offers is removed, and the user is told", async () => {
    let autoclavesDown = true;
    let offered = ELIGIBLE;
    installAdapter((url) => {
      if (url === "/biological-waste-destructions") return [RECORD];
      if (url === "/biological-waste-destructions/eligible") return offered;
      if (url === "/masterdata/equipment") return autoclavesDown ? new Refusal(500, "no") : [];
      return [];
    });
    const user = await open();
    await screen.findByText("BWD-0001");
    await user.click(screen.getByRole("button", { name: "Record destruction cycle" }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.click(await dialog.findByRole("checkbox", { name: /Destroy CV-104/ }));
    expect(dialog.getByRole("button", { name: /Sign & record \(1/ })).toBeTruthy();

    autoclavesDown = false;
    offered = { thawedVials: [], withdrawnBatches: [] };
    await user.click(dialog.getByRole("button", { name: "Retry" }));
    await dialog.findByText(/no longer available/);
    expect(dialog.getByRole("button", { name: /Sign & record \(0/ })).toBeTruthy();
  });

  it("P2: the cycle fields may shrink to the width of a phone and keep their names", async () => {
    serve();
    const user = await open();
    await screen.findByText("BWD-0001");
    await user.click(screen.getByRole("button", { name: "Record destruction cycle" }));
    const dialog = within(await screen.findByRole("dialog"));
    const cycle = dialog.getByRole("textbox", { name: /Cycle number/ });
    const grid = cycle.closest(".MuiFormControl-root")!.parentElement!;
    // jsdom does not apply media queries, so the grid's own rules are read.
    const rules = Array.from(document.styleSheets).flatMap((s) => Array.from(s.cssRules)).map((r) => r.cssText)
      .filter((css) => Array.from(grid.classList).some((c) => css.includes(`.${c}`)));
    const columns = rules.filter((css) => css.includes("grid-template-columns"));
    expect(columns).toHaveLength(2);
    for (const css of columns) expect(css).toContain("minmax(0");
    expect(dialog.getByRole("textbox", { name: /time/i })).toBeTruthy();
  });

  it("shows nothing as recorded before the server answers", async () => {
    let answer: (value: unknown) => void = () => undefined;
    serve({ write: () => new Promise((resolve) => { answer = resolve; }) });
    const user = await open();
    await screen.findByText("BWD-0001");
    await fillCycle(user);
    await sign(user);
    expect(screen.getByRole("dialog", { name: /Electronic signature/ })).toBeTruthy();
    expect(screen.queryByText(/recorded and signed/)).toBeNull();
    await act(async () => answer({ ...RECORD, reference: "BWD-0009" }));
    await screen.findByText(/BWD-0009 recorded and signed/);
  }, 30000);

  it.each([
    ["2026-01-15", "2026-01-15T13:00:00.000Z"],
    ["2026-07-15", "2026-07-15T12:00:00.000Z"]
  ])("the time picked on %s is the time sent (New York, winter and summer)", async (day, sent) => {
    vi.stubEnv("TZ", "America/New_York");
    const captured = serve();
    const user = await open();
    await screen.findByText("BWD-0001");
    const dialog = await fillCycle(user);
    changeDateField("Cycle started", day);
    const time = dialog.getByRole("textbox", { name: /time/i });
    await user.clear(time);
    await user.type(time, "0800");
    await sign(user);
    await waitFor(() => expect(writes(captured)).toHaveLength(1));
    expect((writes(captured)[0].body as { cycleStartedAt: string }).cycleStartedAt).toBe(sent);
  }, 30000);

  it("asks before throwing typed entries away, and shows no translation key", async () => {
    serve();
    const user = await open();
    await screen.findByText("BWD-0001");
    await user.click(screen.getByRole("button", { name: "Record destruction cycle" }));
    const dialog = within(await screen.findByRole("dialog"));
    await dialog.findByText("CV-104");
    expect(rawKeys(["biologicalWaste", "signature", "common"])).toEqual([]);
    await user.type(dialog.getByRole("textbox", { name: /Cycle number/ }), "412");
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    await screen.findByRole("alertdialog", { name: /Discard/ });
    expect(screen.getByDisplayValue("412")).toBeTruthy();
  });

  it("failed vials are a failure with Retry, never 'none eligible'", async () => {
    let fail = false;
    serve({ eligible: () => (fail ? new Refusal(500, "no vials list") : ELIGIBLE) });
    const user = await open();
    await screen.findByText("BWD-0001");
    fail = true;
    await user.click(screen.getByRole("button", { name: "Record destruction cycle" }));
    const dialog = within(await screen.findByRole("dialog"));
    await dialog.findByText("no vials list");
    expect(dialog.queryByText(/No thawed vials are eligible/)).toBeNull();
    fail = false;
    await user.click(dialog.getByRole("button", { name: "Retry" }));
    await dialog.findByText("CV-104");
  });
});
