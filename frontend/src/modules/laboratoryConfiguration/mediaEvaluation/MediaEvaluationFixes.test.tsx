import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AxiosAdapter } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../../services/apiClient";
import { resetDraftDb } from "../../../services/drafts/draftTestUtils";
import {
  disk, fail, installAdapter, makeChallenge, makeEvaluation, renderRoutes, seedAuth, setPhoneViewport
} from "../media/mediaTestHarness";
import { MediaEvaluationPage } from "./MediaEvaluationPage";
import { MediaEvaluationRecordPage } from "./MediaEvaluationRecordPage";
import type { MediaEvaluationChallenge } from "./types/mediaEvaluationTypes";

const originalAdapter = apiClient.defaults.adapter;
const originalMatchMedia = window.matchMedia;
const LIST = "/laboratory-configuration/media-evaluation";

const VIAL = { thawEventId: 302, cryovialCode: "CRYO-9", thawedAt: "2026-12-28T08:00:00Z", thawedByName: "Sam", usedInMediaLots: [] };
const BATCH = {
  id: 9, code: "CRYO-B9", approvalStatus: "Approved", isDestroyed: false, isExpired: false, organismId: 2,
  vialsRemaining: 4, numberOfVialsPrepared: 10
};
const WITH_SOURCE = { cryovialId: 9, cryovial: { id: 9, code: "CRYO-9" } } as unknown as Partial<MediaEvaluationChallenge>;
const INCUBATED = {
  ...WITH_SOURCE,
  incubationId: 1,
  incubation: { id: 1, startedAt: "2026-12-20T08:00:00Z", expectedReadingAt: "2026-12-22T08:00:00Z" },
  isReadyToRead: true
} as unknown as Partial<MediaEvaluationChallenge>;

interface Server {
  challenges: MediaEvaluationChallenge[];
  vials?: unknown;
  disks?: unknown;
  batches?: unknown;
  onPost?: (url: string) => unknown;
}

function serve(server: Server) {
  return installAdapter((url, method) => {
    if (method === "post") return server.onPost?.(url) ?? {};
    if (url === "/media-evaluations/41") return makeEvaluation(server.challenges);
    if (url.endsWith("/thawed-vials")) return server.vials ?? [VIAL];
    if (url === "/inventory/materials") return server.disks ?? [disk(70)];
    if (url === "/cryovials") return server.batches ?? [BATCH];
    if (url === "/masterdata/equipment") return [{ id: 3, name: "INC-01" }];
    if (url === "/media/released") return [];
    if (url === "/masterdata/media-evaluation-photo-settings") return [];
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

const card = () => screen.findByRole("heading", { level: 1, name: /TSA-100/ });
const count = (requests: { url: string; method: string }[], url: string) =>
  requests.filter((r) => r.method === "get" && r.url === url).length;

async function choose(user: ReturnType<typeof userEvent.setup>, combobox: RegExp, option: RegExp) {
  await user.click(await screen.findByRole("combobox", { name: combobox }));
  await user.click(await screen.findByRole("option", { name: option }));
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
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("organism sources", () => {
  it("renders two challenges without a source without an endless update (B1)", async () => {
    // An endless update only warns and never returns, so the warning is turned into a failure that stops it.
    let looped = false;
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      if (!looped && args.join(" ").includes("Maximum update depth")) {
        looped = true;
        throw new Error("Maximum update depth");
      }
    });
    serve({ challenges: [makeChallenge(), makeChallenge({ id: 89 })] });
    const user = userEvent.setup();
    open();
    await card();
    await waitFor(() => expect(screen.getAllByRole("combobox", { name: /Thawed vial or disk/i })).toHaveLength(2));
    await user.click(screen.getAllByRole("combobox", { name: /Thawed vial or disk/i })[0]);
    await user.click(await screen.findByRole("option", { name: /Disk 70/ }));
    expect(looped).toBe(false);
  });

  it("offers only in-stock disks of the organism, in the list and to the scanner (B2)", async () => {
    serve({
      challenges: [makeChallenge()],
      disks: [disk(70), disk(71, { status: "Expired" }), disk(72, { status: "OutOfStock" }), disk(73, { organismId: 5 })]
    });
    const answer = apiClient.defaults.adapter as (config: Parameters<AxiosAdapter>[0]) => ReturnType<AxiosAdapter>;
    apiClient.defaults.adapter = (config) => {
      if (config.url !== "/scan/resolve") return answer(config);
      return Promise.resolve({
        config, status: 200, statusText: "OK", headers: {},
        data: { success: true, data: { entityType: "MaterialStockLot", entityId: 71, code: "LY-71", name: "Disk 71" } }
      });
    };
    const user = userEvent.setup();
    open();
    await card();
    await user.click(await screen.findByRole("combobox", { name: /Thawed vial or disk/i }));
    const offered = (await screen.findAllByRole("option")).map((o) => o.textContent ?? "").join("|");
    expect(offered).toContain("Disk 70");
    expect(offered).not.toMatch(/Disk 7[123]/);
    await user.keyboard("{Escape}");
    await user.type(screen.getByRole("textbox", { name: /Scan/i }), "LY-71{Enter}");
    await waitFor(() => expect(screen.getByRole("button", { name: /^Assign/i }).hasAttribute("disabled")).toBe(true));
  });

  it.each([
    { list: "thawed vials", part: { vials: fail(500) }, text: /Server said no/ },
    { list: "disks", part: { disks: fail(500), vials: [] }, text: /disks could not be loaded|Could not load.*disk/i },
    { list: "batches", part: { batches: fail(500), vials: [], disks: [] }, text: /batches could not be loaded|Could not load.*batch/i }
  ])("shows a failed $list list as failed with Retry, never as none available (B8)", async ({ part, text }) => {
    const server: Server = { challenges: [makeChallenge()], ...part };
    const requests = serve(server);
    const user = userEvent.setup();
    open();
    await card();
    expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/No approved cryovial batch/i)).toBeNull();
    if (!("batches" in part)) {
      // Never opened by itself, but a failed list is no dead end: the user can open the form and thaw.
      expect(screen.queryByRole("button", { name: /Thaw & use/i })).toBeNull();
      expect(await screen.findByRole("button", { name: "Thaw a new vial" })).toBeTruthy();
    }
    const before = requests.length;
    await user.click(screen.getAllByRole("button", { name: "Retry" })[0]);
    await waitFor(() => expect(requests.length).toBeGreaterThan(before));
  });
});

describe("five steps: version sent, 409 keeps what was typed, the next try uses the new version", () => {
  interface Step {
    name: string;
    url: string;
    start: Partial<MediaEvaluationChallenge>;
    part?: Partial<Server>;
    fill: (user: ReturnType<typeof userEvent.setup>) => Promise<void>;
    button: RegExp;
    kept: () => void;
  }
  const value = (label: RegExp) => (screen.getByLabelText(label) as HTMLInputElement).value;
  const steps: Step[] = [
    {
      name: "select thawed vial", url: "/media-evaluations/challenges/88/thawed-vial", start: {},
      fill: (u) => choose(u, /Thawed vial or disk/i, /CRYO-9/), button: /^Assign/i,
      kept: () => expect(screen.getByRole("combobox", { name: /Thawed vial or disk/i }).textContent).toContain("CRYO-9")
    },
    {
      name: "thaw a vial", url: "/media-evaluations/challenges/88/thaw-vial", start: {}, part: { vials: [], disks: [] },
      fill: async (u) => {
        await choose(u, /batch/i, /CRYO-B9/);
        await u.type(screen.getByRole("textbox", { name: /Notes/i }), "morning");
      },
      button: /Thaw & use/i,
      kept: () => expect(value(/Notes/i)).toBe("morning")
    },
    {
      name: "select disk", url: "/media-evaluations/challenges/88/lyophilized-disk", start: {},
      fill: (u) => choose(u, /Thawed vial or disk/i, /Disk 70/), button: /^Assign/i,
      kept: () => expect(screen.getByRole("combobox", { name: /Thawed vial or disk/i }).textContent).toContain("Disk 70")
    },
    {
      name: "record incubation", url: "/media-evaluations/challenges/88/incubation", start: WITH_SOURCE,
      fill: (u) => choose(u, /Incubator/i, /INC-01/), button: /Record incubation/i,
      kept: () => expect(screen.getByRole("combobox", { name: /Incubator/i }).textContent).toContain("INC-01")
    },
    {
      name: "save result", url: "/media-evaluations/challenges/88/result", start: INCUBATED,
      fill: async (u) => {
        await u.type(await screen.findByLabelText(/Previous media count/i), "52");
        await u.type(screen.getByLabelText(/New media count/i), "48");
        await u.type(screen.getByLabelText(/Reference lot code or description/i), "OLD-1");
      },
      button: /Save result/i,
      kept: () => expect([value(/Previous media count/i), value(/New media count/i)]).toEqual(["52", "48"])
    }
  ];

  it.each(steps)("$name", async ({ url, start, part, fill, button, kept }) => {
    let version = 11;
    let posts = 0;
    const server: Server = {
      challenges: [makeChallenge({ ...start, version })],
      ...part,
      onPost: () => {
        posts += 1;
        version = 12;
        server.challenges = [makeChallenge({ ...start, version })];
        return posts === 1 ? fail(409) : {};
      }
    };
    const requests = serve(server);
    const user = userEvent.setup();
    open();
    await card();
    await fill(user);
    const lists = ["/inventory/materials", "/cryovials"].map((u) => count(requests, u));

    await user.click(screen.getByRole("button", { name: button }));
    expect(await screen.findByText(/Someone else changed this evaluation\. The latest version has been loaded/)).toBeTruthy();
    // Vials, batches and disks are read again as well (B11).
    await waitFor(() => {
      expect(count(requests, "/inventory/materials")).toBeGreaterThan(lists[0]);
      expect(count(requests, "/cryovials")).toBeGreaterThan(lists[1]);
    });
    kept();

    await user.click(screen.getByRole("button", { name: button }));
    await waitFor(() => expect(requests.filter((r) => r.method === "post")).toHaveLength(2));
    const sent = requests.filter((r) => r.method === "post");
    expect(sent.map((r) => r.url)).toEqual([url, url]);
    expect(sent.map((r) => r.ifMatch)).toEqual(['"11"', '"12"']);
  });

  it.each(steps.slice(0, 3))("$name: the incubation that follows is sent with the version the server gave back", async ({ start, part, fill, button }) => {
    const server: Server = {
      challenges: [makeChallenge(start)],
      ...part,
      onPost: () => {
        server.challenges = [makeChallenge({ ...WITH_SOURCE, version: 30 })];
        return {};
      }
    };
    const requests = serve(server);
    const user = userEvent.setup();
    open();
    await card();
    await fill(user);
    await user.click(screen.getByRole("button", { name: button }));
    await choose(user, /Incubator/i, /INC-01/);
    await user.click(screen.getByRole("button", { name: /Record incubation/i }));
    await waitFor(() => expect(requests.filter((r) => r.method === "post")).toHaveLength(2));
    expect(requests.filter((r) => r.method === "post").map((r) => r.ifMatch)).toEqual(['"11"', '"30"']);
  });

  it("sends the version the server gave back in the following step, and locks steps in server order", async () => {
    let step = 0;
    const server: Server = {
      challenges: [makeChallenge(WITH_SOURCE)],
      onPost: () => {
        step += 1;
        server.challenges = [makeChallenge({ ...INCUBATED, version: 20 })];
        return {};
      }
    };
    const requests = serve(server);
    const user = userEvent.setup();
    open();
    await card();
    expect(screen.getByText("Record incubation before entering a result.")).toBeTruthy();
    expect(screen.queryByLabelText(/Previous media count/i)).toBeNull();
    await choose(user, /Incubator/i, /INC-01/);
    await user.click(screen.getByRole("button", { name: /Record incubation/i }));
    await user.type(await screen.findByLabelText(/Previous media count/i), "52");
    await user.type(screen.getByLabelText(/New media count/i), "48");
    await user.type(screen.getByLabelText(/Reference lot code or description/i), "OLD-1");
    await user.click(screen.getByRole("button", { name: /Save result/i }));
    await waitFor(() => expect(step).toBe(2));
    expect(requests.filter((r) => r.method === "post").map((r) => r.ifMatch)).toEqual(['"11"', '"20"']);
  });
});

describe("keeping what was typed and asking before discarding", () => {
  it("keeps typed counts through the History tab and back (B10)", async () => {
    serve({ challenges: [makeChallenge(INCUBATED)] });
    const user = userEvent.setup();
    open();
    await card();
    await user.type(await screen.findByLabelText(/Previous media count/i), "52");
    await user.click(screen.getByRole("tab", { name: "History" }));
    await user.click(screen.getByRole("tab", { name: "Evaluation" }));
    expect((screen.getByLabelText(/Previous media count/i) as HTMLInputElement).value).toBe("52");
  });

  it.each([
    { what: "a typed count", start: INCUBATED, fill: async (u: ReturnType<typeof userEvent.setup>) => { await u.type(await screen.findByLabelText(/Previous media count/i), "5"); } },
    { what: "a chosen disk", start: {}, fill: (u: ReturnType<typeof userEvent.setup>) => choose(u, /Thawed vial or disk/i, /Disk 70/) },
    { what: "a chosen incubator", start: WITH_SOURCE, fill: (u: ReturnType<typeof userEvent.setup>) => choose(u, /Incubator/i, /INC-01/) }
  ])("asks before leaving with $what", async ({ start, fill }) => {
    serve({ challenges: [makeChallenge(start)] });
    const user = userEvent.setup();
    const { router } = open();
    await card();
    await fill(user);
    await act(() => router.navigate(LIST));
    const question = await screen.findByRole("alertdialog");
    expect(router.state.location.pathname).toBe(`${LIST}/41`);
    expect(within(question).getByRole("button", { name: /Cancel|Keep|Stay/i })).toBeTruthy();
  });

  it("asks before leaving with typed thaw notes", async () => {
    serve({ challenges: [makeChallenge()], vials: [], disks: [] });
    const user = userEvent.setup();
    const { router } = open();
    await card();
    await user.type(await screen.findByRole("textbox", { name: /Notes/i }), "x");
    await act(() => router.navigate(LIST));
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    expect(router.state.location.pathname).toBe(`${LIST}/41`);
  });

  it("does not ask when nothing was typed", async () => {
    serve({ challenges: [makeChallenge(), makeChallenge({ id: 89 })] });
    const { router } = open();
    await card();
    await act(() => router.navigate(LIST));
    await waitFor(() => expect(router.state.location.pathname).toBe(LIST));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

describe("automatic reload (B6)", () => {
  it("counts focus and visibilitychange once, not sooner than the minimum interval, and keeps data when it fails", async () => {
    let broken = false;
    const requests = installAdapter((url) => {
      if (url === "/media-evaluations/41") return broken ? fail(500) : makeEvaluation([makeChallenge(INCUBATED)]);
      if (url === "/masterdata/equipment") return [];
      return [];
    });
    const user = userEvent.setup();
    const start = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    open();
    await card();
    await user.type(await screen.findByLabelText(/Previous media count/i), "52");
    const loads = () => count(requests, "/media-evaluations/41");
    const comeBack = () =>
      act(() => {
        window.dispatchEvent(new Event("focus"));
        document.dispatchEvent(new Event("visibilitychange"));
        return Promise.resolve();
      });

    await comeBack();
    expect(loads()).toBe(1);
    clock.mockReturnValue(start + 6_000);
    broken = true;
    await comeBack();
    await waitFor(() => expect(loads()).toBe(2));
    expect(await screen.findByText("Could not load this media evaluation.")).toBeTruthy();
    expect((screen.getByLabelText(/Previous media count/i) as HTMLInputElement).value).toBe("52");
  });
});

describe("evaluations register", () => {
  it("says the load failed, never that there is nothing, and Retry asks again (B12)", async () => {
    const requests = installAdapter((url) => (url === "/media-evaluations" ? fail(500) : []));
    const user = userEvent.setup();
    open(LIST);
    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(screen.queryByText(/No media evaluations/i)).toBeNull();
    await user.click(retry);
    await waitFor(() => expect(count(requests, "/media-evaluations")).toBe(2));
  });

  it("has Refresh and status-first cards on the phone (B19)", async () => {
    setPhoneViewport(true);
    const requests = installAdapter((url) =>
      url === "/media-evaluations" ? [makeEvaluation([makeChallenge()])] : []
    );
    const user = userEvent.setup();
    open(LIST);
    expect(await screen.findByText(/TSA-100/)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Refresh evaluations" }));
    await waitFor(() => expect(count(requests, "/media-evaluations")).toBe(2));
  });
});

describe("lookups (B19)", () => {
  it("are cancelled when the user leaves the page", async () => {
    serve({ challenges: [makeChallenge()] });
    const answer = apiClient.defaults.adapter as (config: Parameters<AxiosAdapter>[0]) => ReturnType<AxiosAdapter>;
    const signals: { url: string; signal: AbortSignal }[] = [];
    apiClient.defaults.adapter = (config) => {
      if (["/cryovials", "/inventory/materials", "/masterdata/equipment"].includes(config.url ?? "")) {
        signals.push({ url: config.url ?? "", signal: config.signal as AbortSignal });
        return new Promise(() => undefined);
      }
      return answer(config);
    };
    const { unmount } = open();
    await card();
    await waitFor(() => expect(signals.map((s) => s.url).sort()).toEqual(["/cryovials", "/inventory/materials", "/masterdata/equipment"]));
    unmount();
    expect(signals.every((s) => s.signal.aborted)).toBe(true);
  });
});
