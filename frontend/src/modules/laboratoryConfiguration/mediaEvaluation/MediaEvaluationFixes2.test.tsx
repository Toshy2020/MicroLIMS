// Second round of corrections of the media evaluation pages: thawing, permissions, loading and the prior lot.
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PERMISSIONS } from "../../../routes/routes";
import { apiClient } from "../../../services/apiClient";
import { resetDraftDb } from "../../../services/drafts/draftTestUtils";
import {
  ALL_PERMISSIONS, disk, fail, installAdapter, makeChallenge, makeEvaluation, makeLot, renderRoutes, seedAuth,
  setPhoneViewport
} from "../media/mediaTestHarness";
import { formatTemperatureRange } from "./evaluationDisplay";
import { MediaEvaluationPage } from "./MediaEvaluationPage";
import { MediaEvaluationRecordPage } from "./MediaEvaluationRecordPage";
import type { MediaEvaluationChallenge } from "./types/mediaEvaluationTypes";

const originalAdapter = apiClient.defaults.adapter;
const originalMatchMedia = window.matchMedia;
const LIST = "/laboratory-configuration/media-evaluation";

const BATCH = {
  id: 9, code: "CRYO-B9", approvalStatus: "Approved", isDestroyed: false, isExpired: false, organismId: 2,
  vialsRemaining: 4, numberOfVialsPrepared: 10
};
const INCUBATED = {
  cryovialId: 9,
  cryovial: { id: 9, code: "CRYO-9" },
  incubationId: 1,
  incubation: { id: 1, temperature: "30.00-35.00", duration: "24-72", startedAt: "2026-12-20T08:00:00Z" },
  isReadyToRead: true
} as unknown as Partial<MediaEvaluationChallenge>;

interface Server {
  challenges?: MediaEvaluationChallenge[];
  vials?: unknown;
  disks?: unknown;
  batches?: unknown;
  released?: unknown;
  settings?: unknown;
}

function serve(server: Server) {
  return installAdapter((url, method) => {
    if (method === "post") return {};
    if (url === "/media-evaluations/41") return makeEvaluation(server.challenges ?? [makeChallenge()]);
    if (url.endsWith("/thawed-vials")) return server.vials ?? [];
    if (url === "/inventory/materials") return server.disks ?? [disk(70)];
    if (url === "/cryovials") return server.batches ?? [BATCH];
    if (url === "/masterdata/equipment") return [{ id: 3, name: "INC-01" }];
    if (url === "/media/released") return server.released ?? [];
    if (url === "/masterdata/media-evaluation-photo-settings") return server.settings ?? [];
    return [];
  });
}

const open = (entry = `${LIST}/41`) =>
  renderRoutes(
    [
      { path: LIST, element: <MediaEvaluationPage /> },
      { path: `${LIST}/:id`, element: <MediaEvaluationRecordPage /> }
    ],
    entry
  );

const title = () => screen.findByRole("heading", { level: 1, name: /TSA-100/ });
const never = () => new Promise(() => undefined);
type User = ReturnType<typeof userEvent.setup>;
const without = (permission: string) => ALL_PERMISSIONS.filter((p) => p !== permission);

async function choose(user: User, combobox: RegExp, option: RegExp) {
  await user.click(await screen.findByRole("combobox", { name: combobox }));
  await user.click(await screen.findByRole("option", { name: option }));
}

async function thawNew(user: User) {
  await user.click(await screen.findByRole("button", { name: "Thaw a new vial" }));
  await choose(user, /batch/i, /CRYO-B9/);
}

beforeEach(async () => {
  await resetDraftDb();
  setPhoneViewport(false);
  seedAuth();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  apiClient.defaults.adapter = originalAdapter;
  window.matchMedia = originalMatchMedia;
  vi.restoreAllMocks();
});

describe("thawing is never a dead end (R1, R5)", () => {
  it("a failed disk list and no thawed vial: the user opens the form and thaws", async () => {
    const requests = serve({ disks: fail(500) });
    const user = userEvent.setup();
    open();
    await title();
    await thawNew(user);
    await user.click(screen.getByRole("button", { name: /Thaw & use/i }));
    await waitFor(() => expect(requests.filter((r) => r.method === "post").map((r) => r.url))
      .toEqual(["/media-evaluations/challenges/88/thaw-vial"]));
  });

  it("without Materials.Manage the disks are not asked for, and thawing works", async () => {
    seedAuth(without(PERMISSIONS.MATERIALS_MANAGE));
    const requests = serve({ disks: fail(403) });
    const user = userEvent.setup();
    open();
    await title();
    expect(await screen.findByText("Lyophilized disks cannot be listed with your permissions.")).toBeTruthy();
    await choose(user, /batch/i, /CRYO-B9/);
    expect(screen.getByRole("button", { name: /Thaw & use/i }).hasAttribute("disabled")).toBe(false);
    expect(requests.filter((r) => r.url === "/inventory/materials")).toHaveLength(0);
    expect(screen.queryByText(/could not be loaded/i)).toBeNull();
  });

  it("without Media.Prepare the prior lots are not asked for, and the text field is there", async () => {
    seedAuth(without(PERMISSIONS.MEDIA_PREPARE));
    const requests = serve({ challenges: [makeChallenge(INCUBATED)], released: fail(403) });
    open();
    await title();
    expect(await screen.findByText(/Prior lots cannot be listed with your permissions/)).toBeTruthy();
    expect(screen.getByLabelText(/Reference lot code or description/i)).toBeTruthy();
    expect(requests.filter((r) => r.url === "/media/released")).toHaveLength(0);
    expect(screen.queryByText(/could not be loaded/i)).toBeNull();
  });
});

describe("a list still loading is not empty (R6)", () => {
  it("does not open the thaw form by itself while the disks are loading", async () => {
    serve({ disks: never() });
    open();
    await title();
    expect(await screen.findByRole("button", { name: "Thaw a new vial" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Thaw & use/i })).toBeNull();
  });

  it("says the batches are loading, not that there is none", async () => {
    serve({ batches: never(), disks: [] });
    open();
    await title();
    expect(await screen.findByText(/Loading cryovial batches/)).toBeTruthy();
    expect(screen.queryByText(/No approved, unexpired batch|No approved cryovial batch/i)).toBeNull();
  });
});

describe("a batch no longer offered (R7)", () => {
  it.each([
    { left: "another batch", others: [{ ...BATCH, id: 10, code: "CRYO-B10" }] },
    { left: "no batch", others: [] }
  ])("cannot be sent, with $left left", async ({ others }) => {
    const server: Server = { disks: fail(500) };
    server.batches = [BATCH, ...others];
    const requests = serve(server);
    const user = userEvent.setup();
    open();
    await title();
    await thawNew(user);
    server.batches = [{ ...BATCH, isDestroyed: true }, ...others];
    await user.click(screen.getAllByRole("button", { name: "Retry" })[0]);
    expect(await screen.findByText(/The batch chosen earlier is no longer offered/)).toBeTruthy();
    const thaw = screen.queryByRole("button", { name: /Thaw & use/i });
    expect(thaw === null || thaw.hasAttribute("disabled")).toBe(true);
    expect(requests.filter((r) => r.method === "post")).toHaveLength(0);
  });
});

const priorLot = (id: number) => makeLot(id, { lotNumber: `PRIOR-${id}` });

async function counts(user: User) {
  await user.type(await screen.findByLabelText(/Previous media count/i), "52");
  await user.type(screen.getByLabelText(/New media count/i), "48");
}

async function save(user: User, requests: { method: string; body: unknown }[]) {
  await user.click(screen.getByRole("button", { name: /Save result/i }));
  await waitFor(() => expect(requests.filter((r) => r.method === "post")).toHaveLength(1));
  return requests.find((r) => r.method === "post")?.body as { referenceMediaId: unknown; referenceMediaLabel: unknown };
}

const manual = () => screen.queryByLabelText(/Reference lot code or description/i) as HTMLInputElement | null;

describe("what is on screen is what is sent for the prior lot (R3)", () => {
  it("keeps typed text when the list arrives after Retry", async () => {
    const server: Server = { challenges: [makeChallenge(INCUBATED)], released: fail(500) };
    const requests = serve(server);
    const user = userEvent.setup();
    open();
    await title();
    await counts(user);
    await user.type(manual()!, "OLD-1");
    server.released = [priorLot(5)];
    await user.click(screen.getAllByRole("button", { name: "Retry" })[0]);
    await waitFor(() => expect(requests.filter((r) => r.url === "/media/released")).toHaveLength(2));
    expect(await screen.findByRole("combobox", { name: /reference lot|prior lot/i })).toBeTruthy();
    expect(manual()?.value).toBe("OLD-1");
    const body = await save(user, requests);
    expect([body.referenceMediaId, body.referenceMediaLabel]).toEqual([null, "OLD-1"]);
  });

  it("keeps the lot first shown when a reread lists another one first", async () => {
    const server: Server = { challenges: [makeChallenge(INCUBATED)], released: [priorLot(5)], disks: fail(500) };
    const requests = serve(server);
    const user = userEvent.setup();
    open();
    await title();
    await counts(user);
    const lot = await screen.findByRole("combobox", { name: /reference lot|prior lot/i });
    expect(lot.textContent).toContain("PRIOR-5");
    server.released = [priorLot(6)];
    await user.click(screen.getAllByRole("button", { name: "Retry" })[0]);
    await waitFor(() => expect(requests.filter((r) => r.url === "/media/released")).toHaveLength(2));
    expect(screen.getByRole("combobox", { name: /reference lot|prior lot/i }).textContent).toContain("PRIOR-5");
    expect((await save(user, requests)).referenceMediaId).toBe(5);
  });
});

describe("a changed prior lot is unsaved work (R9)", () => {
  it.each([false, true])("asks only when changed: %s", async (change) => {
    serve({ challenges: [makeChallenge(INCUBATED)], released: [priorLot(5), priorLot(6)] });
    const user = userEvent.setup();
    const { router } = open();
    await title();
    await screen.findByRole("combobox", { name: /reference lot|prior lot/i });
    if (change) await choose(user, /reference lot|prior lot/i, /PRIOR-6/);
    await act(() => router.navigate(LIST));
    if (change) expect(await screen.findByRole("alertdialog")).toBeTruthy();
    else await waitFor(() => expect(router.state.location.pathname).toBe(LIST));
  });

  it("does not ask after the incubation was saved", async () => {
    const server: Server = { challenges: [makeChallenge({ cryovialId: 9, cryovial: { id: 9, code: "CRYO-9" } } as never)] };
    const requests = serve(server);
    const user = userEvent.setup();
    const { router } = open();
    await title();
    await choose(user, /Incubator/i, /INC-01/);
    server.challenges = [makeChallenge(INCUBATED)];
    await user.click(screen.getByRole("button", { name: /Record incubation/i }));
    await screen.findByLabelText(/Previous media count/i);
    expect(requests.filter((r) => r.method === "post")).toHaveLength(1);
    await act(() => router.navigate(LIST));
    await waitFor(() => expect(router.state.location.pathname).toBe(LIST));
  });
});

describe("how values are written (P5, P6, P9)", () => {
  it.each([
    ["30.00-35.00", "30–35 °C"],
    ["20.50-25.00", "20.5–25 °C"],
    ["100", "100 °C"],
    ["30-35 °C", "30–35 °C"],
    ["room temperature", "room temperature"]
  ])("writes %s as %s", (sent, shown) => {
    expect(formatTemperatureRange(sent)).toBe(shown);
  });

  it("shows the organism source, one ATCC and a 44 px Save result on the phone", async () => {
    setPhoneViewport(true);
    const challenge = makeChallenge({
      ...INCUBATED,
      organism: { id: 2, scientificName: "Staphylococcus aureus", atccNumber: "ATCC 6538", commonName: null, description: null }
    });
    serve({ challenges: [challenge] });
    open();
    await title();
    expect(screen.getByText("(ATCC 6538)")).toBeTruthy();
    expect(screen.queryByText(/ATCC ATCC/)).toBeNull();
    expect(screen.getByText("Organism source")).toBeTruthy();
    expect(screen.getByText("30–35 °C")).toBeTruthy();
    const button = await screen.findByRole("button", { name: /Save result/i });
    // jsdom applies no media queries, so the rule for the narrowest width is read from the style sheets.
    const css = [...document.querySelectorAll("style")].map((s) => s.textContent).join("");
    const heights = [...button.classList].flatMap((c) =>
      [...css.matchAll(new RegExp(`@media \\(min-width: ?0px\\)\\{\\.${c}\\{[^}]*?min-height: ?(\\d+px)`, "g"))].map((m) => m[1])
    );
    expect(heights).toEqual(["44px"]);
  });
});

describe("an old address with ?status= (Q2)", () => {
  it("is turned into the table filter and reports nothing", async () => {
    installAdapter((url) =>
      url === "/media-evaluations"
        ? [{ ...makeEvaluation([]), status: "Completed" }, { ...makeEvaluation([]), id: 42, media: makeLot(101) }]
        : []
    );
    const { router } = open(`${LIST}?status=Completed`);
    await waitFor(() => expect(router.state.location.search).toBe("?f.status=Completed"));
    expect(await screen.findByText(/TSA-100/)).toBeTruthy();
    expect(screen.queryByText(/TSA-101/)).toBeNull();
    expect(within(document.body).queryByText(/Not applied/)).toBeNull();
  });
});

describe("an automatic reload and the photo settings (R12)", () => {
  it("keeps the file chooser's input, so a chosen file is still received", async () => {
    const requests = serve({ challenges: [makeChallenge(INCUBATED)] });
    const start = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    const user = userEvent.setup();
    open();
    await title();
    await user.click(await screen.findByRole("button", { name: /add.*photo|photo.*add/i }));
    const input = await waitFor(() => {
      const found = document.querySelector("input[type=file]");
      expect(found).toBeTruthy();
      return found;
    });
    clock.mockReturnValue(start + 6_000);
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    await waitFor(() => expect(requests.filter((r) => r.url === "/media-evaluations/41")).toHaveLength(2));
    expect(document.querySelector("input[type=file]")).toBe(input);
  });

  it("asks for the settings again on Retry", async () => {
    const server: Server = { challenges: [makeChallenge(INCUBATED)], settings: fail(500) };
    const requests = serve(server);
    const user = userEvent.setup();
    open();
    await title();
    const retry = await screen.findByRole("button", { name: "Retry" });
    server.settings = [];
    const asked = () => requests.filter((r) => r.url === "/masterdata/media-evaluation-photo-settings").length;
    const before = asked();
    await user.click(retry);
    await waitFor(() => expect(asked()).toBe(before + 1));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Retry" })).toBeNull());
  });
});
