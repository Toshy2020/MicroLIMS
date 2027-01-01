// Second round of corrections of the media lot pages: texts, frame, tabs, permissions and late answers.
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AxiosAdapter } from "axios";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetUiStateCache } from "../../../hooks/useUiState";
import { PERMISSIONS } from "../../../routes/routes";
import { apiClient } from "../../../services/apiClient";
import { STATUS_TONE } from "../../../theme/statusTokens";
import { MediaLotRecordPage } from "./MediaLotRecordPage";
import { MediaPage } from "./MediaPage";
import { assertNoRawKeys } from "./mediaRedesignSupport";
import {
  ALL_PERMISSIONS, fail, installAdapter, makeChallenge, makeEvaluation, makeLot, makeSummary, MATERIAL,
  renderRoutes, seedAuth, setPhoneViewport
} from "./mediaTestHarness";

const originalAdapter = apiClient.defaults.adapter;
const originalMatchMedia = window.matchMedia;
const LIST = "/laboratory-configuration/media";

type Handler = (url: string, method: string) => unknown;

function serve(extra: Handler = () => undefined) {
  return installAdapter((url, method) => {
    const own = extra(url, method);
    if (own !== undefined) return own;
    if (url === "/media") return [makeLot(10, { version: 7 })];
    if (url === "/media/10") return makeLot(10, { version: 7 });
    if (url === "/media/10/summary") return makeSummary(makeLot(10, { version: 7 }));
    if (url === "/media/awaiting-approval") return [{ id: 10 }];
    if (url === "/actions/media/10") return [{ action: "media.release", allowed: true }];
    if (url === "/signature-meanings") return { Approved: "Approve lot", "Rejected:Media": "Reject lot" };
    if (url === "/inventory/materials") return [MATERIAL];
    return method === "post" ? {} : [];
  });
}

const open = (entry: string) =>
  renderRoutes(
    [
      { path: LIST, element: <MediaPage /> },
      { path: `${LIST}/:id`, element: <MediaLotRecordPage /> }
    ],
    entry
  );

const recordTitle = () => screen.findByRole("heading", { level: 1, name: /TSA-10/ });
const listTitle = () => screen.findByRole("heading", { level: 1, name: "Media lots" });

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

async function openSignature(user: ReturnType<typeof userEvent.setup>, button: string) {
  await recordTitle();
  await waitFor(() => expect(screen.getByRole("button", { name: button }).getAttribute("aria-disabled")).not.toBe("true"));
  await user.click(screen.getByRole("button", { name: button }));
  return screen.findByRole("dialog");
}

describe("no translation key reaches the screen (P1)", () => {
  it.each([
    { button: "Release lot", sign: "Sign and approve", comment: "" },
    { button: "Reject lot", sign: "Sign and reject", comment: "pH" }
  ])("$button window, also after a failure without a server message", async ({ button, sign, comment }) => {
    serve((url) => (url === "/media/10/release" ? { __status: 500, __data: {} } : undefined));
    const user = userEvent.setup();
    open(`${LIST}/10`);
    const dialog = await openSignature(user, button);
    assertNoRawKeys(document.body);
    if (comment) {
      expect(within(dialog).getByRole("textbox", { name: /Comment \(required\)/ })).toBeTruthy();
      await user.type(within(dialog).getByRole("textbox", { name: /Comment/ }), comment);
    }
    await user.type(within(dialog).getByLabelText(/^Password/), "secret");
    await user.click(within(dialog).getByRole("button", { name: sign }));
    expect((await within(dialog).findAllByRole("alert")).length).toBeGreaterThan(0);
    assertNoRawKeys(document.body);
  });

  it("prepare window", async () => {
    serve();
    const user = userEvent.setup();
    open(LIST);
    await user.click(await screen.findByRole("button", { name: /Prepare media lot/i }));
    await screen.findByRole("dialog");
    assertNoRawKeys(document.body);
  });
});

describe("the two tabs of the register (P2)", () => {
  it("has the same title and tabs on both, and reports no filter for ?tab=", async () => {
    serve();
    const user = userEvent.setup();
    const { router } = open(`${LIST}?tab=lots`);
    await listTitle();
    expect(screen.queryByText(/Not applied/)).toBeNull();
    await user.click(screen.getByRole("tab", { name: "Approved stock" }));
    await waitFor(() => expect(router.state.location.search).toContain("tab=approved"));
    await listTitle();
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    expect(screen.queryByText(/Not applied/)).toBeNull();
  });

  it.each(["lots", "approved"])("still reports a really unknown parameter on the %s tab", async (tab) => {
    serve();
    open(`${LIST}?tab=${tab}&f.bogus=1`);
    await listTitle();
    expect(await screen.findByText(/Not applied: .*bogus/)).toBeTruthy();
  });

  it("reports nothing for ?tab= on the lot page", async () => {
    serve();
    open(`${LIST}/10?tab=history`);
    await recordTitle();
    expect(screen.queryByText(/Not applied/)).toBeNull();
  });
});

// The page adds no padding of its own around the frame the register uses.
function paddedAncestors(start: HTMLElement) {
  const padded: string[] = [];
  for (let el = start.parentElement; el && el !== document.body; el = el.parentElement) {
    const { paddingLeft } = window.getComputedStyle(el);
    if (parseFloat(paddingLeft || "0") > 0) padded.push(paddingLeft);
  }
  return padded;
}

describe("the frame of the lot page (P3)", () => {
  it.each([
    { state: "loaded", extra: (() => undefined) as Handler },
    { state: "failed", extra: ((url) => (url === "/media" ? fail(500) : undefined)) as Handler },
    { state: "loading", extra: ((url) => (url === "/media" ? new Promise(() => undefined) : undefined)) as Handler }
  ])("$state: no second padding and a link back", async ({ state, extra }) => {
    serve(extra);
    open(`${LIST}/10`);
    if (state === "failed") await screen.findByRole("button", { name: "Retry" });
    const heading = await screen.findByRole("heading", {
      level: 1, name: state === "loaded" ? /TSA-10/ : "Media lots"
    });
    expect(screen.getByRole("link", { name: /Media lots/ })).toBeTruthy();
    expect(paddedAncestors(heading)).toEqual([]);
  });
});

describe("outcomes (P4)", () => {
  it("are green for Conform and red for NonConform in the shared table", () => {
    expect([STATUS_TONE.Conform, STATUS_TONE.NonConform, STATUS_TONE.Approved])
      .toEqual(["notDetected", "detected", "notDetected"]);
  });
});

describe("the evaluation tab of the lot (P5, P6, P7)", () => {
  const challenge = makeChallenge({
    organism: { id: 2, scientificName: "Staphylococcus aureus", atccNumber: "ATCC 6538", commonName: null, description: null },
    lyophilizedDiskId: 70,
    lyophilizedDisk: { materialName: "SA disk" },
    incubationId: 1,
    incubation: { id: 1, temperature: "30.00-35.00", duration: "24-72" }
  } as unknown as Parameters<typeof makeChallenge>[0]);
  const extra: Handler = (url) =>
    url === "/media-evaluations" ? [makeEvaluation([challenge])]
    : url === "/media-evaluations/41" ? makeEvaluation([challenge])
    : url === "/media" ? [makeLot(100)]
    : url === "/media/100/summary" ? makeSummary(makeLot(100))
    : undefined;

  it.each([false, true])("phone %s: organism source, tidy temperature, and cards on the phone", async (phone) => {
    setPhoneViewport(phone);
    serve(extra);
    const user = userEvent.setup();
    open(`${LIST}/100`);
    await screen.findByRole("heading", { level: 1, name: /TSA-100/ });
    await user.click(screen.getByRole("tab", { name: /Evaluation/ }));
    expect(await screen.findByText("30–35 °C, 24-72h")).toBeTruthy();
    expect(screen.getByText("Organism source")).toBeTruthy();
    expect(screen.queryByText("Cryovial")).toBeNull();
    expect(screen.getByText("SA disk")).toBeTruthy();
    expect(screen.queryByRole("table") === null).toBe(phone);
  });
});

describe("a late answer and the signature window (R2)", () => {
  const lots = (version: number) => [makeLot(10, { version }), makeLot(11, { version: 3 })];

  it.each([
    { next: "another lot", row: 11, version: '"3"' },
    { next: "the same lot opened again", row: 10, version: '"7"' }
  ])("does not reach $next", async ({ row, version }) => {
    let hold = false;
    let answer: ((value: unknown) => void) | undefined;
    let posts = 0;
    let broken = false;
    const requests = serve((url, method) => {
      if (url === "/media") {
        if (hold) return new Promise((resolve) => { answer = resolve; });
        return broken ? fail(500) : lots(7);
      }
      if (url === "/media/awaiting-approval") return [{ id: 10 }, { id: 11 }];
      if (url.startsWith("/actions/media/")) return [{ action: "media.release", allowed: true }];
      if (method === "post" && url.endsWith("/release")) {
        posts += 1;
        if (posts === 1) {
          broken = true;
          return fail(409);
        }
        return {};
      }
      return undefined;
    });
    const user = userEvent.setup();
    open(LIST);
    const choose = async (lot: number, item: string) => {
      await user.click(await screen.findByRole("button", { name: `Row actions for ${lot}` }));
      await waitFor(() => expect(screen.getByRole("menuitem", { name: item }).getAttribute("aria-disabled")).toBeNull());
      await user.click(screen.getByRole("menuitem", { name: item }));
      return screen.findByRole("dialog");
    };

    const first = await choose(10, "Reject lot");
    await user.type(within(first).getByRole("textbox", { name: /Comment/ }), "pH out of range");
    await user.type(within(first).getByLabelText(/^Password/), "secret");
    await user.click(within(first).getByRole("button", { name: "Sign and reject" }));
    const retry = await within(first).findByRole("button", { name: "Retry" });
    hold = true;
    await user.click(retry);
    await waitFor(() => expect(answer).toBeTruthy());
    await user.click(within(first).getByRole("button", { name: "Cancel" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: /Discard/i }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    hold = false;
    broken = false;
    const second = await choose(row, "Release lot");
    await act(async () => {
      answer?.(lots(8));
      await Promise.resolve();
    });
    expect(within(second).getByText(`TSA-${row}`)).toBeTruthy();
    await user.type(within(second).getByLabelText(/^Password/), "secret");
    await user.click(within(second).getByRole("button", { name: "Sign and approve" }));
    await waitFor(() => expect(requests.filter((r) => r.method === "post")).toHaveLength(2));
    const sent = requests.filter((r) => r.method === "post")[1];
    expect([sent.url, sent.ifMatch]).toEqual([`/media/${row}/release`, version]);
    expect(sent.body).toStrictEqual({ password: "secret", approved: true });
  });
});

describe("a failed summary is unknown, not empty (R4)", () => {
  it("says the parts could not be loaded", async () => {
    serve((url) => (url === "/media/10/summary" ? fail(500) : undefined));
    open(`${LIST}/10`);
    await recordTitle();
    // Prepared by, autoclave, additives, evaluation, signatures and timeline.
    await waitFor(() => expect(screen.getAllByText("Could not be loaded.")).toHaveLength(5));
    expect(screen.queryByText(/No additives recorded/)).toBeNull();
    expect(screen.queryByText(/No evaluation record linked/)).toBeNull();
  });
});

describe("user names on the approved stock list (P8)", () => {
  const users = (requests: { url: string }[]) => requests.filter((r) => r.url === "/users");
  const released: Handler = (url) => (url === "/media/released" ? [makeLot(10, { preparedByUserId: 1 })] : undefined);

  it("are not asked for without the permission", async () => {
    const requests = serve(released);
    open(`${LIST}?tab=approved`);
    expect((await screen.findAllByText("User #1")).length).toBeGreaterThan(0);
    expect(users(requests)).toHaveLength(0);
  });

  it("say so when they cannot be loaded", async () => {
    seedAuth([...ALL_PERMISSIONS, PERMISSIONS.USERS_MANAGE]);
    const requests = serve((url) => (url === "/users" ? fail(500) : released(url, "get")));
    const user = userEvent.setup();
    open(`${LIST}?tab=approved`);
    expect(await screen.findByText(/Could not load the names of the preparers/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(users(requests)).toHaveLength(2));
  });
});

describe("the lists of the prepare window (R8)", () => {
  it("are cancelled when the window is closed", async () => {
    serve();
    const answer = apiClient.defaults.adapter as (config: Parameters<AxiosAdapter>[0]) => ReturnType<AxiosAdapter>;
    const signals: AbortSignal[] = [];
    apiClient.defaults.adapter = (config) => {
      const url = config.url ?? "";
      if (["/masterdata/equipment", "/inventory/materials"].includes(url) || url.includes("solution")) {
        if (!config.signal) return answer(config);
        signals.push(config.signal as AbortSignal);
        return new Promise(() => undefined);
      }
      return answer(config);
    };
    const user = userEvent.setup();
    open(LIST);
    await user.click(await screen.findByRole("button", { name: /Prepare media lot/i }));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(signals.length).toBeGreaterThanOrEqual(6));
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(signals.every((s) => s.aborted)).toBe(true));
  });
});

describe("a failed availability check (R12)", () => {
  it.each([false, true])("phone %s: the decision stays possible and the notice shows", async (phone) => {
    setPhoneViewport(phone);
    serve((url) => (url === "/actions/media/10" ? fail(500) : undefined));
    open(`${LIST}/10`);
    await recordTitle();
    expect(await screen.findByText(/reasons.*unavailable|could not check/i)).toBeTruthy();
    const release = screen.getByRole("button", { name: "Release lot" });
    await waitFor(() => expect(release.getAttribute("aria-disabled")).not.toBe("true"));
  });
});

describe("the message after preparing (R12)", () => {
  it("is shown once, not again after the page is loaded again", async () => {
    serve();
    const message = "Media lot TSA-10 successfully prepared.";
    const { router, unmount } = open(`${LIST}/10`);
    await act(() => router.navigate(`${LIST}/10`, { state: { prepared: { message } } }));
    unmount();
    cleanup();

    const first = renderRoutes(
      [{ path: `${LIST}/:id`, element: <MediaLotRecordPage /> }],
      { pathname: `${LIST}/10`, state: { prepared: { message } } }
    );
    expect(await screen.findByText(message)).toBeTruthy();
    await waitFor(() => expect(first.router.state.location.state).toBeNull());
    const location = first.router.state.location;
    cleanup();
    renderRoutes([{ path: `${LIST}/:id`, element: <MediaLotRecordPage /> }], { pathname: location.pathname, state: location.state });
    await recordTitle();
    expect(screen.queryByText(message)).toBeNull();
  });
});
