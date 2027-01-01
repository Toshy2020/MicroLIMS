// Batch 5b behaviour of the cryovial page: versions and refusals, nothing shown
// as done before the server answered, expiry from the server only.
import { act, cleanup, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "../../../i18n";
import { PERMISSIONS } from "../../../routes/routes";
import { apiClient } from "../../../services/apiClient";
import { healthService } from "../../../services/healthService";
import { rawKeys, usePhoneWidth } from "../rawKeys.testSupport";
import { installAdapter, originalAdapter, Refusal, renderAt, signInWith, writes, type Captured } from "../requestFixtureSupport";
import { CryovialsPage } from "./CryovialsPage";
import { useCryovialWindows } from "./useCryovialWindows";
import type { CryovialItem } from "./types/cryovialTypes";

const batch = (over: Partial<CryovialItem> & { id: number; code: string }): CryovialItem => ({
  version: 3,
  materialId: 10,
  material: { id: 10, materialName: "E. coli lyophilised", batchNumber: "B-100", manufacturerName: "ATCC Direct" },
  organismId: 20,
  organism: { id: 20, scientificName: "Escherichia coli", atccNumber: "ATCC 8739" },
  organismNameSnapshot: "Escherichia coli",
  manufacturerName: "ATCC Direct",
  expiryDate: "2027-06-30T00:00:00Z",
  numberOfVialsPrepared: 10,
  vialsRemaining: 6,
  storageCondition: "DF-01",
  physicalCheckConfirmed: true,
  physicalCheckText: "ok",
  preparedAt: "2026-10-01T08:00:00Z",
  preparedByUserId: 5,
  approvalStatus: "Approved",
  isDestroyed: false,
  isExpired: false,
  ...over
});

const APPROVED = batch({ id: 1, code: "CV-001" });
const PENDING = batch({ id: 2, code: "CV-002", approvalStatus: "PendingReview", version: 4 });
const SERVER_NOW = new Date("2026-12-30T10:00:00Z");
const MEANINGS = { Approved: "I approve this record.", "Rejected:Cryovial": "I reject this batch.", CryovialBatchWithdrawn: "I withdraw this cryovial batch from use." };
const ALL = [PERMISSIONS.CRYOVIALS_MANAGE, PERMISSIONS.CRYOVIALS_APPROVE];
const NAMESPACES = ["cryovials", "register", "signature"];

function serve(rows: () => CryovialItem[], write: (request: Captured) => unknown = () => ({})) {
  return installAdapter((url, method, request) => {
    if (url === "/signature-meanings") return MEANINGS;
    if (url === "/labels/status") return [];
    if (method !== "get") return write(request);
    if (url === "/cryovials") return rows();
    return [];
  });
}

async function open(permissions = ALL, userId?: number) {
  signInWith(permissions);
  if (userId !== undefined) localStorage.setItem("microlims_user_id", String(userId));
  const user = userEvent.setup();
  renderAt(<CryovialsPage />);
  return user;
}

async function choose(user: ReturnType<typeof userEvent.setup>, code: string, action: string | RegExp) {
  await user.click(await screen.findByRole("button", { name: `Row actions for ${code}` }));
  await user.click(await screen.findByRole("menuitem", { name: action }));
}

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(healthService, "serverTime").mockResolvedValue(SERVER_NOW);
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  apiClient.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
});

describe("refused because somebody else changed the batch", () => {
  const conflict = () => new Refusal(409, "Changed by another user.");

  it("thaw: sends the version, keeps the reason, reads again and claims nothing", async () => {
    let rows = [APPROVED];
    const captured = serve(() => rows, () => {
      rows = [{ ...APPROVED, version: 8 }];
      return conflict();
    });
    const user = await open();
    await choose(user, "CV-001", /Thaw/);
    const reason = await screen.findByRole("textbox", { name: /reason/i });
    await user.type(reason, "GPT of lot 12");
    await user.click(screen.getByRole("button", { name: /Confirm|Thaw/ }));

    await screen.findByText(/nothing was saved/i);
    expect(writes(captured)).toHaveLength(1);
    expect(writes(captured)[0].ifMatch).toBe('"3"');
    expect((reason as HTMLTextAreaElement).value).toBe("GPT of lot 12");
    expect(screen.queryByText(/CV-001.*thawed/i)).toBeNull();
    expect(captured.filter((r) => r.url === "/cryovials")).toHaveLength(2);
  });

  it.each([
    ["Approve batch", "Sign and approve", true],
    ["Reject batch", "Sign and reject", false]
  ])("%s: comment kept, password emptied, window says nothing was saved", async (action, confirm, approved) => {
    const captured = serve(() => [PENDING], conflict);
    const user = await open();
    await choose(user, "CV-002", action);
    const dialog = await screen.findByRole("dialog", { name: /Electronic signature/ });
    await within(dialog).findByText(/I (approve|reject) this/);
    await user.type(within(dialog).getByRole("textbox", { name: /comment/i }), "Checked the log");
    await user.type(within(dialog).getByLabelText(/^password/i), "pw-123");
    await user.click(within(dialog).getByRole("button", { name: confirm }));

    await within(dialog).findByText(/nothing was saved/i);
    expect(writes(captured)).toHaveLength(1);
    expect(writes(captured)[0]).toMatchObject({ url: "/cryovials/2/approve", ifMatch: '"4"', body: { approved } });
    expect((within(dialog).getByLabelText(/^password/i) as HTMLInputElement).value).toBe("");
    expect((within(dialog).getByRole("textbox", { name: /comment/i }) as HTMLInputElement).value).toBe("Checked the log");
  });

  it("destroy: sends the version, empties the password and cannot be repeated once the batch no longer allows it", async () => {
    let rows = [APPROVED];
    const captured = serve(() => rows, () => {
      rows = [{ ...APPROVED, version: 9, isDestroyed: true }];
      return conflict();
    });
    const user = await open();
    await choose(user, "CV-001", /Destroy/);
    const dialog = await screen.findByRole("dialog");
    const reason = within(dialog).getByRole("textbox", { name: /Reason for destruction/ });
    await user.type(reason, "Contaminated batch");
    await within(dialog).findByText("I withdraw this cryovial batch from use.");
    await user.type(within(dialog).getByLabelText(/^Password/), "pw-123");
    await user.click(within(dialog).getByRole("button", { name: "Confirm Destruction" }));

    await within(dialog).findByText(/nothing was saved/i);
    expect((within(dialog).getByLabelText(/^Password/) as HTMLInputElement).value).toBe("");
    expect((reason as HTMLTextAreaElement).value).toBe("Contaminated batch");
    await waitFor(() =>
      expect((within(dialog).getByRole("button", { name: "Confirm Destruction" }) as HTMLButtonElement).disabled).toBe(true)
    );
    expect(writes(captured)).toHaveLength(1);
    expect(writes(captured)[0]).toMatchObject({
      url: "/cryovials/1/destroy", ifMatch: '"3"', body: { reason: "Contaminated batch", password: "pw-123" }
    });
  });

  it("destroy: nothing is sent without a password and a reason of at least 5 characters; a typed reason asks before closing", async () => {
    const captured = serve(() => [APPROVED]);
    const user = await open();
    await choose(user, "CV-001", /Destroy/);
    const dialog = await screen.findByRole("dialog");
    const confirm = within(dialog).getByRole("button", { name: "Confirm Destruction" }) as HTMLButtonElement;
    const reason = within(dialog).getByRole("textbox", { name: /Reason for destruction/ });
    expect(confirm.disabled).toBe(true);
    await within(dialog).findByText("I withdraw this cryovial batch from use.");

    // A reason without a password, then a password with a short reason: neither can be signed.
    await user.type(reason, "Contaminated");
    expect(confirm.disabled).toBe(true);
    await user.clear(reason);
    await user.type(within(dialog).getByLabelText(/^Password/), "pw-123");
    expect(confirm.disabled).toBe(true);
    await user.type(reason, "  four  ");
    expect(confirm.disabled).toBe(true);
    expect(within(dialog).getByText("Reason must be at least 5 characters.")).toBeTruthy();
    expect(writes(captured)).toHaveLength(0);

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    const question = await screen.findByRole("alertdialog", { name: "Discard entries?" });
    await user.click(within(question).getByRole("button", { name: "Cancel" }));
    expect((reason as HTMLTextAreaElement).value).toBe("  four  ");
  });

  it("destroy: after a refused password the reason stays, the password is emptied and nothing is shown as done", async () => {
    const captured = serve(() => [APPROVED], () => new Refusal(400, "Password verification failed. The signature was not applied."));
    const user = await open();
    await choose(user, "CV-001", /Destroy/);
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("I withdraw this cryovial batch from use.");
    const reason = within(dialog).getByRole("textbox", { name: /Reason for destruction/ });
    await user.type(reason, "Contaminated batch");
    await user.type(within(dialog).getByLabelText(/^Password/), "wrong");
    await user.click(within(dialog).getByRole("button", { name: "Confirm Destruction" }));

    await within(dialog).findByText("Password verification failed. The signature was not applied.");
    expect(writes(captured)).toHaveLength(1);
    expect((reason as HTMLTextAreaElement).value).toBe("Contaminated batch");
    expect((within(dialog).getByLabelText(/^Password/) as HTMLInputElement).value).toBe("");
    expect(screen.queryByText(/CV-001.*destroyed/i)).toBeNull();
  });

  it("move storage: sends the version and keeps the reason", async () => {
    const captured = serve(() => [APPROVED], conflict);
    const user = await open();
    await choose(user, "CV-001", "Change storage location");
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Other area" }));
    await user.type(within(dialog).getByRole("textbox", { name: "Storage area *" }), "Freezer 2");
    await user.type(within(dialog).getByRole("textbox", { name: /reason/i }), "Freezer service");
    await user.click(within(dialog).getByRole("button", { name: /^Move/ }));

    await within(dialog).findByText(/nothing was saved/i);
    expect(writes(captured)).toHaveLength(1);
    expect(writes(captured)[0]).toMatchObject({ url: "/cryovials/1/move-storage", ifMatch: '"3"' });
    expect((within(dialog).getByRole("textbox", { name: /reason/i }) as HTMLInputElement).value).toBe("Freezer service");
  });

  it("a late refusal for one batch leaves the window of another alone", async () => {
    let refuse: (err: unknown) => void = () => undefined;
    const reload = vi.fn(async () => [APPROVED, PENDING]);
    const { result } = renderHook(() => useCryovialWindows(reload));
    act(() => result.current.openWindow("thaw", APPROVED));
    const done = vi.fn();
    let first: Promise<unknown> = Promise.resolve();
    act(() => {
      first = result.current
        .submit(() => new Promise((_, reject) => { refuse = reject; }), done)
        .catch(() => undefined);
    });
    act(() => result.current.openWindow("approve", PENDING));
    await act(async () => {
      refuse(Object.assign(new Error("conflict"), { isAxiosError: true, response: { status: 409 } }));
      await first;
    });
    expect(result.current.open).toMatchObject({ action: "approve", conflict: "none", batch: { id: 2 } });
    expect(done).not.toHaveBeenCalled();
  });

  it("a late success for one batch does not close the window of another", async () => {
    let answer: () => void = () => undefined;
    const { result } = renderHook(() => useCryovialWindows(vi.fn(async () => [])));
    act(() => result.current.openWindow("destroy", APPROVED));
    const done = vi.fn();
    let first: Promise<unknown> = Promise.resolve();
    act(() => {
      first = result.current.submit(() => new Promise<void>((resolve) => { answer = resolve; }), done);
    });
    act(() => result.current.openWindow("approve", PENDING));
    await act(async () => {
      answer();
      await first;
    });
    expect(done).toHaveBeenCalledWith(APPROVED);
    expect(result.current.open).toMatchObject({ action: "approve", batch: { id: 2 } });
  });
});

describe("nothing is shown as done before the server answers", () => {
  it.each([
    ["destroy", /Destroy/, /CV-001.*destroyed/i],
    ["thaw", /Thaw/, /CV-001.*thawed/i]
  ])("%s", async (_kind, action, sentence) => {
    let answer: (value: unknown) => void = () => undefined;
    serve(() => [APPROVED], () => new Promise((resolve) => { answer = resolve; }));
    const user = await open();
    await choose(user, "CV-001", action);
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox", { name: /reason/i }), "GPT of lot 12");
    if (_kind === "destroy") {
      await within(dialog).findByText("I withdraw this cryovial batch from use.");
      await user.type(within(dialog).getByLabelText(/^Password/), "pw-123");
    }
    await user.click(within(dialog).getByRole("button", { name: /Destroy|Confirm|Thaw/ }));

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.queryByText(sentence)).toBeNull();

    await act(async () => answer({}));
    await screen.findByText(sentence);
  });

  it("approve: no confirmation while the signature is being sent", async () => {
    let answer: (value: unknown) => void = () => undefined;
    serve(() => [PENDING], () => new Promise((resolve) => { answer = resolve; }));
    const user = await open();
    await choose(user, "CV-002", "Approve batch");
    const dialog = await screen.findByRole("dialog", { name: /Electronic signature/ });
    await within(dialog).findByText("I approve this record.");
    await user.type(within(dialog).getByLabelText(/^password/i), "pw-123");
    await user.click(within(dialog).getByRole("button", { name: "Sign and approve" }));

    expect(screen.getByRole("dialog", { name: /Electronic signature/ })).toBeTruthy();
    expect(screen.queryByText(/CV-002.*approved/i)).toBeNull();

    await act(async () => answer({}));
    await screen.findByText(/CV-002.*approved/i);
  });
});

describe("expiry comes from the server", () => {
  const rowOf = (code: string) => screen.getByText(code).closest("tr")!.textContent ?? "";

  it("Expired follows isExpired, Expiring soon follows the server's date", async () => {
    serve(() => [
      // Past for any browser clock, but the server does not call it expired.
      batch({ id: 1, code: "CV-OLD", expiryDate: "2020-01-01T00:00:00Z", isExpired: false }),
      batch({ id: 2, code: "CV-GONE", expiryDate: "2099-01-01T00:00:00Z", isExpired: true }),
      batch({ id: 3, code: "CV-SOON", expiryDate: "2027-01-29T00:00:00Z" }),
      batch({ id: 4, code: "CV-LATER", expiryDate: "2027-01-30T00:00:00Z" })
    ]);
    await open();
    await screen.findByText("CV-SOON");

    expect(rowOf("CV-OLD")).not.toContain("Expired");
    expect(rowOf("CV-GONE")).toContain("Expired");
    await waitFor(() => expect(rowOf("CV-SOON")).toContain("Expiring soon"));
    expect(rowOf("CV-LATER")).not.toContain("Expiring soon");
  });

  it("without the server's time nothing is called expiring soon, and the page says so", async () => {
    vi.mocked(healthService.serverTime).mockRejectedValue(new Error("no time"));
    serve(() => [batch({ id: 3, code: "CV-SOON", expiryDate: new Date(Date.now() + 5 * 86_400_000).toISOString() })]);
    await open();
    await screen.findByText("CV-SOON");

    expect(screen.getByRole("alert").textContent).toMatch(/server/i);
    expect(rowOf("CV-SOON")).not.toContain("Expiring soon");
  });
});

describe("permissions, failures, unsaved entries", () => {
  it("the preparer is told why they cannot approve", async () => {
    serve(() => [PENDING]);
    const user = await open(ALL, 5);
    await user.click(await screen.findByRole("button", { name: "Row actions for CV-002" }));
    const item = await screen.findByRole("menuitem", { name: /Approve batch/ });
    expect(item.getAttribute("aria-disabled")).toBe("true");
    expect(item.textContent).toMatch(/prepared/i);
  });

  it("without approval permission approve, reject and move are not usable", async () => {
    serve(() => [PENDING, APPROVED]);
    const user = await open([PERMISSIONS.CRYOVIALS_MANAGE], 9);
    await user.click(await screen.findByRole("button", { name: "Row actions for CV-002" }));
    for (const name of [/Approve batch/, /Reject batch/]) {
      expect((await screen.findByRole("menuitem", { name })).getAttribute("aria-disabled")).toBe("true");
    }
    await user.keyboard("{Escape}");
    await user.click(await screen.findByRole("button", { name: "Row actions for CV-001" }));
    await screen.findByRole("menuitem", { name: /Thaw/ });
    expect(screen.queryByRole("menuitem", { name: /storage location/ })).toBeNull();
  });

  it("a failed list says so with Retry and never that there are none", async () => {
    let fail = true;
    installAdapter((url) => (url === "/cryovials" ? (fail ? new Refusal(500, "Database is down.") : [APPROVED]) : []));
    const user = await open();

    expect((await screen.findByRole("alert")).textContent).toContain("Database is down.");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText(/no cryovial/i)).toBeNull();

    fail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("CV-001");
  });

  it("a typed thaw reason is not thrown away without asking", async () => {
    serve(() => [APPROVED]);
    const user = await open();
    await choose(user, "CV-001", /Thaw/);
    await user.type(await screen.findByRole("textbox", { name: /reason/i }), "GPT of lot 12");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await screen.findByRole("alertdialog", { name: /Discard/ });
    expect(screen.getByDisplayValue("GPT of lot 12")).toBeTruthy();
  });

  it("no translation key reaches the page, its menu or its windows", async () => {
    serve(() => [PENDING, APPROVED]);
    const user = await open();
    await screen.findByText("CV-001");
    expect(rawKeys(NAMESPACES)).toEqual([]);
    for (const [code, action] of [["CV-001", /Thaw/], ["CV-001", /storage location/], ["CV-001", /Destroy/], ["CV-002", /Approve/]] as const) {
      await choose(user, code, action);
      await screen.findByRole("dialog");
      expect(rawKeys(NAMESPACES)).toEqual([]);
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
    await user.click(screen.getByRole("button", { name: "Prepare vial batch" }));
    await screen.findByRole("dialog");
    expect(rawKeys(NAMESPACES)).toEqual([]);
  }, 30000);

  it("on a phone the filters sit behind one button and the status comes first", async () => {
    const restore = usePhoneWidth();
    try {
      serve(() => [APPROVED]);
      await open();
      await screen.findByText("CV-001");
      expect(screen.getByRole("button", { name: "Filters" }).getAttribute("aria-expanded")).toBe("false");
      expect(screen.queryByRole("table")).toBeNull();
      expect(document.body.textContent!.lastIndexOf("Approved")).toBeLessThan(document.body.textContent!.indexOf("CV-001"));
    } finally {
      restore();
    }
  });

  it("renders in Arabic", async () => {
    await i18n.changeLanguage("ar");
    await i18n.loadNamespaces(["labConfig"]);
    try {
      serve(() => [APPROVED]);
      await open();
      await screen.findByText("CV-001");
    } finally {
      await i18n.changeLanguage("en");
    }
  });
});
