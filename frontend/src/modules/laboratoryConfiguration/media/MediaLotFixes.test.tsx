import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PERMISSIONS } from "../../../routes/routes";
import { apiClient } from "../../../services/apiClient";
import { resetUiStateCache } from "../../../hooks/useUiState";
import { MediaLotRecordPage } from "./MediaLotRecordPage";
import { MediaPage } from "./MediaPage";
import {
  fail, installAdapter, makeLot, makeSummary, MATERIAL, renderRoutes, seedAuth, setPhoneViewport
} from "./mediaTestHarness";

const originalAdapter = apiClient.defaults.adapter;
const originalMatchMedia = window.matchMedia;
const LIST = "/laboratory-configuration/media";
const REASON = "You cannot approve a media lot you prepared or evaluated.";

interface Server {
  lotVersion: number;
  lot?: Parameters<typeof makeLot>[1];
  awaiting?: unknown;
  lots?: unknown;
  summary?: unknown;
  evaluations?: unknown;
  actions?: unknown;
  labels?: unknown;
  onPost?: (url: string) => unknown;
}

function serve(server: Server) {
  return installAdapter((url, method) => {
    if (url === "/labels/status") return server.labels ?? [];
    if (url === "/media/10/release") return server.onPost?.(url) ?? {};
    if (method === "post") return {};
    const lot = () => makeLot(10, { version: server.lotVersion, ...server.lot });
    if (url === "/media") return server.lots ?? [lot()];
    if (url === "/media/10/summary") return server.summary ?? makeSummary(lot());
    if (url === "/media/awaiting-approval") return server.awaiting ?? [{ id: 10 }];
    if (url === "/media-evaluations") return server.evaluations ?? [];
    if (url === "/actions/media/10") return server.actions ?? [{ action: "media.release", allowed: true }];
    if (url === "/signature-meanings") {
      return { Approved: "Approve lot", "Rejected:Media": "Reject lot" };
    }
    if (url === "/inventory/materials") return [MATERIAL];
    return [];
  });
}

const openRecord = (entry: string | { pathname: string; state: unknown } = `${LIST}/10`) =>
  renderRoutes(
    [
      { path: LIST, element: <MediaPage /> },
      { path: `${LIST}/:id`, element: <MediaLotRecordPage /> }
    ],
    entry
  );

const title = () => screen.findByRole("heading", { level: 1, name: /TSA-10/ });
const releaseButton = () => screen.getByRole("button", { name: "Release lot" });
const rejectButton = () => screen.getByRole("button", { name: "Reject lot" });
const enabled = () => waitFor(() => expect(releaseButton().getAttribute("aria-disabled")).not.toBe("true"));

beforeEach(() => {
  resetUiStateCache();
  setPhoneViewport(false);
  seedAuth();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  apiClient.defaults.adapter = originalAdapter;
  window.matchMedia = originalMatchMedia;
});

describe("release and reject requests", () => {
  it.each([
    { button: "Release lot", sign: "Sign and approve", comment: "", approved: true },
    { button: "Reject lot", sign: "Sign and reject", comment: "pH out of range", approved: false }
  ])("$button sends the version on screen, the decision and the comment", async ({ button, sign, comment, approved }) => {
    const requests = serve({ lotVersion: 7 });
    const user = userEvent.setup();
    openRecord();
    await title();
    await enabled();
    await user.click(screen.getByRole("button", { name: button }));
    const dialog = within(await screen.findByRole("dialog"));
    if (comment) await user.type(dialog.getByRole("textbox", { name: /Comment/i }), comment);
    await user.type(dialog.getByLabelText(/^Password/), "secret");
    await user.click(dialog.getByRole("button", { name: sign }));
    await waitFor(() => expect(requests.filter((r) => r.url === "/media/10/release")).toHaveLength(1));
    const sent = requests.find((r) => r.url === "/media/10/release");
    expect(sent?.url).toBe("/media/10/release");
    expect(sent?.ifMatch).toBe('"7"');
    expect(sent?.body).toStrictEqual({ password: "secret", approved, ...(comment ? { comment } : {}) });
  });

  it("asks before discarding a typed comment when the signature window is cancelled", async () => {
    serve({ lotVersion: 7 });
    const user = userEvent.setup();
    openRecord();
    await title();
    await enabled();
    await user.click(rejectButton());
    const dialog = within(await screen.findByRole("dialog"));
    await user.type(dialog.getByRole("textbox", { name: /Comment/i }), "pH");
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
  });
});

describe("409 on a signature (B3)", () => {
  async function rejectAndConflict(server: Server, change: (s: Server) => void) {
    server.onPost = () => {
      change(server);
      return fail(409);
    };
    const requests = serve(server);
    const user = userEvent.setup();
    openRecord();
    await title();
    await enabled();
    await user.click(rejectButton());
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox", { name: /Comment/i }), "pH out of range");
    await user.type(within(dialog).getByLabelText(/^Password/), "secret");
    await user.click(within(dialog).getByRole("button", { name: "Sign and reject" }));
    return { requests, dialog, user };
  }

  const state = (dialog: HTMLElement) => ({
    comment: (within(dialog).getByRole("textbox", { name: /Comment/i }) as HTMLTextAreaElement).value,
    password: (within(dialog).getByLabelText(/^Password/) as HTMLInputElement).value,
    signOff: (within(dialog).getByRole("button", { name: "Sign and reject" }) as HTMLButtonElement).disabled
  });

  it("does not offer signing, or claim a reload, when the reload failed", async () => {
    const { dialog } = await rejectAndConflict({ lotVersion: 7 }, (s) => {
      s.lots = fail(500);
    });
    expect(await within(dialog).findByRole("button", { name: "Retry" })).toBeTruthy();
    expect(dialog.textContent).not.toMatch(/latest version (has been|was) loaded/i);
    expect(state(dialog)).toMatchObject({ comment: "pH out of range", signOff: true });
    expect(screen.getByRole("heading", { level: 1, name: /TSA-10/, hidden: true })).toBeTruthy();
  });

  it("does not offer signing when the lot no longer waits for a decision", async () => {
    const { dialog } = await rejectAndConflict({ lotVersion: 7 }, (s) => {
      s.lotVersion = 8;
      s.lot = { approvalStatus: "Approved", status: "Active", isReleasedForUse: true };
      s.awaiting = [];
    });
    expect(await within(dialog).findByText(/no longer (waits|waiting)|already/i)).toBeTruthy();
    expect(state(dialog)).toMatchObject({ comment: "pH out of range", password: "", signOff: true });
  });

  it("does not offer signing when the server now refuses, and says why", async () => {
    const { dialog } = await rejectAndConflict({ lotVersion: 7 }, (s) => {
      s.lotVersion = 8;
      s.actions = [{ action: "media.release", allowed: false, reason: REASON }];
    });
    expect((await within(dialog).findAllByText(REASON)).length).toBeGreaterThan(0);
    expect(state(dialog)).toMatchObject({ comment: "pH out of range", signOff: true });
  });

  it("offers signing again against the new version after one reload", async () => {
    const { dialog, requests, user } = await rejectAndConflict({ lotVersion: 7 }, (s) => {
      s.lotVersion = 8;
    });
    await waitFor(() => expect(state(dialog)).toMatchObject({ comment: "pH out of range", password: "" }));
    await user.type(within(dialog).getByLabelText(/^Password/), "secret");
    await waitFor(() => expect(state(dialog).signOff).toBe(false));
    expect(requests.filter((r) => r.url === "/media").length).toBe(2);
    await user.click(within(dialog).getByRole("button", { name: "Sign and reject" }));
    await waitFor(() => expect(requests.filter((r) => r.url === "/media/10/release")).toHaveLength(2));
    expect(requests.filter((r) => r.url === "/media/10/release").map((r) => r.ifMatch)).toEqual(['"7"', '"8"']);
  });
});

describe("failed parts of the lot page (B7)", () => {
  it("shows a failed summary with Retry", async () => {
    const requests = serve({ lotVersion: 1, summary: fail(500) });
    const user = userEvent.setup();
    openRecord();
    await title();
    const retry = await screen.findByRole("button", { name: "Retry" });
    await user.click(retry);
    await waitFor(() => expect(requests.filter((r) => r.url === "/media/10/summary")).toHaveLength(2));
  });

  it("calls the status unknown, not Pending evaluation, when the approval queue failed", async () => {
    serve({ lotVersion: 1, awaiting: fail(500) });
    openRecord();
    await title();
    expect(screen.queryByText("Pending evaluation")).toBeNull();
    expect(screen.queryByRole("button", { name: "Release lot" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Retry" }).length).toBeGreaterThan(0);
  });

  it("does not ask for evaluations a user may not read, and shows the challenges from the summary", async () => {
    seedAuth([PERMISSIONS.MEDIA_PREPARE]);
    const requests = serve({
      lotVersion: 1,
      summary: makeSummary(makeLot(10), {
        evaluation: {
          evaluationType: "GrowthPromotion", status: "Completed", outcome: "Conform",
          assignedAt: "2026-12-18T09:00:00Z", completedAt: "2026-12-20T09:00:00Z", completedByName: "A",
          challenges: [{ organismName: "Escherichia coli", outcome: "Conform" }]
        } as unknown as ReturnType<typeof makeSummary>["evaluation"]
      })
    });
    const user = userEvent.setup();
    openRecord();
    await title();
    await user.click(screen.getByRole("tab", { name: "Evaluation" }));
    expect(await screen.findByText(/Escherichia coli/)).toBeTruthy();
    expect(requests.filter((r) => r.url.startsWith("/media-evaluations"))).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });
});

describe("release and reject gate and Print label (B9)", () => {
  it.each([false, true])("keeps both off while the availability is loading (phone %s)", async (phone) => {
    setPhoneViewport(phone);
    let answer: (value: unknown) => void = () => undefined;
    serve({ lotVersion: 1, actions: new Promise((resolve) => (answer = resolve)) });
    const user = userEvent.setup();
    openRecord();
    await title();
    const off = (node: HTMLElement) => node.getAttribute("aria-disabled") === "true" || node.hasAttribute("disabled");
    expect(off(releaseButton())).toBe(true);
    if (phone) {
      await user.click(screen.getByRole("button", { name: "More" }));
      expect(off(screen.getByRole("menuitem", { name: /Reject lot/ }))).toBe(true);
    } else {
      expect(off(rejectButton())).toBe(true);
    }
    await act(async () => answer([{ action: "media.release", allowed: true }]));
  });

  it("writes the server's reason once and offers Print label on the phone", async () => {
    setPhoneViewport(true);
    serve({ lotVersion: 1, actions: [{ action: "media.release", allowed: false, reason: REASON }] });
    openRecord();
    await title();
    expect(await screen.findAllByText(REASON)).toHaveLength(1);
    expect(screen.getByRole("button", { name: /Print label/i })).toBeTruthy();
  });

  it("opens the print window for this lot from the record page (B16)", async () => {
    seedAuth([PERMISSIONS.MEDIA_PREPARE, PERMISSIONS.LABELS_REPRINT]);
    serve({
      lotVersion: 1,
      labels: [{ entityType: "MediaLot", entityId: 10, canPrint: true, blockedReason: null, printCount: 0, defaultCopies: 1 }]
    });
    const user = userEvent.setup();
    openRecord();
    await title();
    await user.click(await screen.findByRole("button", { name: /Print label/i }));
    const dialog = await screen.findByRole("dialog", { name: "Print labels" });
    expect(await within(dialog).findByText("TSA-10")).toBeTruthy();
  });
});

describe("prepared lot message and legacy address (B5, B15)", () => {
  it("shows the message handed over once, not again after Back", async () => {
    serve({ lotVersion: 1 });
    const { router } = openRecord({
      pathname: `${LIST}/10`,
      state: { from: LIST, prepared: { message: "Media lot TSA-10 successfully prepared." } }
    });
    expect(await screen.findByText("Media lot TSA-10 successfully prepared.")).toBeTruthy();
    await waitFor(() => expect((router.state.location.state as { prepared?: unknown }).prepared).toBeUndefined());
    await act(() => router.navigate(LIST));
    await act(() => router.navigate(-1));
    await title();
    expect(screen.queryByText("Media lot TSA-10 successfully prepared.")).toBeNull();
  });

  it.each(["abc", "0", "-1"])("opens the register normally for ?mediaId=%s", async (mediaId) => {
    serve({ lotVersion: 1 });
    const { router } = openRecord(`${LIST}?mediaId=${mediaId}`);
    expect(await screen.findByText("TSA-10")).toBeTruthy();
    expect(router.state.location.pathname).toBe(LIST);
  });

  it("does not say there are no lots when the lots failed to load (B12)", async () => {
    const requests = serve({ lotVersion: 1, lots: fail(500) });
    const user = userEvent.setup();
    openRecord(LIST);
    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(screen.queryByText(/No media lots/i)).toBeNull();
    const before = requests.filter((r) => r.url === "/media").length;
    await user.click(retry);
    await waitFor(() => expect(requests.filter((r) => r.url === "/media").length).toBeGreaterThan(before));
  });
});

describe("Mark out of stock (B19)", () => {
  it.each([
    { what: "released and Active, expiry passed", lot: { status: "Active" as const, isReleasedForUse: true, approvalStatus: "Approved" as const, isExpired: true }, shown: true },
    { what: "already out of stock", lot: { status: "OutOfStock" as const, isReleasedForUse: true, approvalStatus: "Approved" as const }, shown: false },
    { what: "not released", lot: { status: "Prepared" as const, isReleasedForUse: false }, shown: false }
  ])("is offered exactly as the server allows it: $what", async ({ lot, shown }) => {
    serve({ lotVersion: 1, lot, awaiting: [] });
    openRecord();
    await title();
    expect(screen.queryByRole("button", { name: "Mark out of stock" }) !== null).toBe(shown);
  });
});
