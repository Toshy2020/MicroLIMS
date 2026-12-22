import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { BatchConfirmatoryPlatingPanel } from "./BatchConfirmatoryPlatingPanel";
import type {
  ConfirmatoryStartDto,
  EligibleLocationForConfirmationDto,
  PathogenTestingSessionDto
} from "../types/pathogenSessionTypes";

// Only the HTTP service layer and the lookups are replaced; the real panel runs.
const service = vi.hoisted(() => ({
  getEligibleConfirmations: vi.fn(),
  startConfirmatorySetup: vi.fn(),
  saveConfirmatoryReadings: vi.fn()
}));
vi.mock("../services/PathogenSessionService", () => ({ PathogenSessionService: service }));
vi.mock("../../../services/masterDataOptions", () => ({
  masterDataOptions: {
    getReleasedMedia: vi.fn(async () => [
      { id: 31, materialId: 5, lotNumber: "TSI-01", materialName: "TSI", expiryDate: "2030-01-01T00:00:00Z" },
      { id: 32, materialId: 5, lotNumber: "TSI-02", materialName: "TSI", expiryDate: "2030-01-01T00:00:00Z" },
      { id: 33, materialId: 6, lotNumber: "TSA-01", materialName: "TSA", expiryDate: "2030-01-01T00:00:00Z" }
    ]),
    getEquipment: vi.fn(async () => [{ id: 41, code: "INC-1", name: "Incubator one", location: "Lab" }])
  }
}));

const eligible = (id: number, name: string): EligibleLocationForConfirmationDto => ({
  locationId: id, primaryObservationId: id + 100, locationName: name, testOrderId: 9, testCode: "PATH", testDisplayName: "Pathogen",
  growthObservation: "GrowthConforming", growthObservationDisplay: "Growth Conforming (Presumptive +)", requiredConfirmatoryMediaCount: 1
});
const locations = [eligible(11, "Room A"), eligible(12, "Room B"), eligible(13, "Room C")];

const start = (over: Partial<ConfirmatoryStartDto>): ConfirmatoryStartDto => ({
  incubationId: 1, isOpen: true, hasLocationList: true, locationIds: [11, 12], startedAtUtc: "2026-12-20T08:00:00Z", completedAtUtc: null, ...over
});

function sessionWith(starts: ConfirmatoryStartDto[]): PathogenTestingSessionDto {
  return {
    sampleId: 1, resultMatrix: [],
    assignedTests: [{ testOrderId: 9, testCode: "PATH", displayName: "Pathogen", steps: [], confirmatoryStarts: starts }]
  } as unknown as PathogenTestingSessionDto;
}

function panelOf(session: PathogenTestingSessionDto, onUpdated = vi.fn(), onNext: () => void = () => undefined, onDirtyChange?: (dirty: boolean) => void) {
  return (
    <PinnedLightTheme>
      <MemoryRouter>
        <BatchConfirmatoryPlatingPanel session={session} onNext={onNext} onBack={() => undefined} onUpdated={onUpdated} onDirtyChange={onDirtyChange} />
      </MemoryRouter>
    </PinnedLightTheme>
  );
}

function renderPanel(session: PathogenTestingSessionDto, onUpdated = vi.fn(), onNext: () => void = () => undefined, onDirtyChange?: (dirty: boolean) => void) {
  const view = render(panelOf(session, onUpdated, onNext, onDirtyChange));
  return { rerenderWith: (next: PathogenTestingSessionDto) => view.rerender(panelOf(next, onUpdated, onNext, onDirtyChange)) };
}

const twoMedia = (id: number, name: string): EligibleLocationForConfirmationDto => ({ ...eligible(id, name), requiredConfirmatoryMediaCount: 2 });
const plate = (mediumIndex: number, observation: string, materialId = 5) => ({
  id: mediumIndex + 1, mediumIndex, materialId, materialName: "TSI", observation, recordedAtUtc: "2026-12-21T08:00:00Z"
});

beforeEach(() => {
  service.getEligibleConfirmations.mockResolvedValue(locations);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  service.startConfirmatorySetup.mockReset();
  service.saveConfirmatoryReadings.mockReset();
});

describe("BatchConfirmatoryPlatingPanel with saved confirmatory locations (G45 item 11)", () => {
  it("holds a new location back while a start is open and says why, and the read-out offers only the covered locations", async () => {
    const user = userEvent.setup();
    renderPanel(sessionWith([start({})]));

    expect(await screen.findByText(/Cannot start yet: Room C\. The confirmatory incubation for Room A and Room B is still open and closes when all of its locations are read\./)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Start Confirmatory Incubation" }) as HTMLButtonElement).disabled).toBe(true);

    await user.click(screen.getByRole("button", { name: "2. Plate Observations" }));

    expect(screen.getByText("Room A")).toBeTruthy();
    expect(screen.getByText("Room B")).toBeTruthy();
    expect(screen.queryByText("Room C")).toBeNull();
    expect(screen.getByText(/Locations not on a confirmatory incubation yet: Room C\./)).toBeTruthy();
  });

  it("starts the next incubation for only the locations no start covers once the earlier one has closed", async () => {
    const user = userEvent.setup();
    const updated = sessionWith([start({ isOpen: false, completedAtUtc: "2026-12-21T08:00:00Z" }), start({ incubationId: 2, locationIds: [13] })]);
    service.startConfirmatorySetup.mockResolvedValue(updated);
    const onUpdated = vi.fn();
    renderPanel(sessionWith([start({ isOpen: false, completedAtUtc: "2026-12-21T08:00:00Z" })]), onUpdated);

    const button = await screen.findByRole("button", { name: "Start Confirmatory Incubation" });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    await user.click(button);

    await waitFor(() => expect(service.startConfirmatorySetup).toHaveBeenCalledTimes(1));
    expect(service.startConfirmatorySetup.mock.calls[0][1].locationIds).toEqual([13]);
    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(updated));
  });

  it("sends readings only for the covered locations", async () => {
    const user = userEvent.setup();
    service.saveConfirmatoryReadings.mockResolvedValue(sessionWith([start({})]));
    renderPanel(sessionWith([start({})]));
    await user.click(await screen.findByRole("button", { name: "2. Plate Observations" }));

    // This start saved no media, so the analyst names the medium that was used (the screen does not guess it).
    await user.click(await screen.findByRole("combobox", { name: /Medium 1 of PATH/ }));
    await user.click(await screen.findByRole("option", { name: "TSI" }));
    for (const radio of screen.getAllByRole("radio", { name: "Conf (+)" })) await user.click(radio);
    await user.click(screen.getAllByRole("button", { name: /Save Readings & Continue/ })[0]);

    await waitFor(() => expect(service.saveConfirmatoryReadings).toHaveBeenCalledTimes(1));
    const readings = service.saveConfirmatoryReadings.mock.calls[0][1].readings;
    expect(readings.map((r: { locationPathogenObservationId: number }) => r.locationPathogenObservationId).sort()).toEqual([111, 112]);
  });

  it("shows no entry rows for locations with no start and no earlier reading, and says they need a start first", async () => {
    const user = userEvent.setup();
    const session = sessionWith([]);
    session.resultMatrix = [{ sampleLocationId: 11, testCode: "PATH", confirmatoryPlates: [{ mediumIndex: 0, observation: "NoGrowth" }] }] as unknown as PathogenTestingSessionDto["resultMatrix"];
    renderPanel(session);

    await user.click(await screen.findByRole("button", { name: "2. Plate Observations" }));

    expect(screen.getByText("Room A")).toBeTruthy();
    expect(screen.queryByText("Room B")).toBeNull();
    expect(screen.queryByText("Room C")).toBeNull();
    expect(screen.getByText(/Locations not on a confirmatory incubation yet: Room B and Room C\./)).toBeTruthy();
  });

  it("keeps offering every eligible location for a start made before the list existed", async () => {
    const user = userEvent.setup();
    renderPanel(sessionWith([start({ hasLocationList: false, locationIds: [] })]));

    await user.click(await screen.findByRole("button", { name: "2. Plate Observations" }));

    expect(screen.getByText("Room A")).toBeTruthy();
    expect(screen.getByText("Room B")).toBeTruthy();
    expect(screen.getByText("Room C")).toBeTruthy();
    expect(screen.queryByText(/not on a confirmatory incubation yet/)).toBeNull();
  });
});

describe("BatchConfirmatoryPlatingPanel readings (G45 round 4)", () => {
  const radio = (name: string) => screen.getAllByRole("radio", { name });

  it("sends the medium the start saved, not a guessed one, and only the readings that are new", async () => {
    const user = userEvent.setup();
    const session = sessionWith([start({ media: [{ mediumIndex: 0, materialId: 77, mediaLotId: 31 }] })]);
    session.resultMatrix = [{ sampleLocationId: 11, testCode: "PATH", confirmatoryPlates: [plate(0, "NoGrowth", 77)] }] as unknown as PathogenTestingSessionDto["resultMatrix"];
    service.saveConfirmatoryReadings.mockResolvedValue(session);
    renderPanel(session);
    await user.click(await screen.findByRole("button", { name: "2. Plate Observations" }));

    // Room A is already stored; only Room B is read now.
    const groups = screen.getAllByRole("radiogroup");
    await user.click(within(groups[1]).getByRole("radio", { name: "Conf (+)" }));
    await user.click(screen.getAllByRole("button", { name: /Save Readings & Continue/ })[0]);

    await waitFor(() => expect(service.saveConfirmatoryReadings).toHaveBeenCalledTimes(1));
    expect(service.saveConfirmatoryReadings.mock.calls[0][1].readings).toEqual([
      { locationPathogenObservationId: 112, mediumIndex: 0, materialId: 77, observation: "GrowthConforming" }
    ]);
  });

  it("saves the locations whose media are all read while another still waits, and stays on the screen", async () => {
    const user = userEvent.setup();
    service.getEligibleConfirmations.mockResolvedValue([twoMedia(11, "Room A"), twoMedia(12, "Room B")]);
    const session = sessionWith([start({ media: [{ mediumIndex: 0, materialId: 5, mediaLotId: 31 }, { mediumIndex: 1, materialId: 6, mediaLotId: 32 }] })]);
    service.saveConfirmatoryReadings.mockResolvedValue(session);
    const onNext = vi.fn();
    renderPanel(session, vi.fn(), onNext);
    await user.click(await screen.findByRole("button", { name: "2. Plate Observations" }));

    const save = () => screen.getAllByRole("button", { name: /Save Readings & Continue/ })[0] as HTMLButtonElement;
    expect(save().disabled).toBe(true);
    expect(screen.getByText(/Nothing new to save/)).toBeTruthy();

    const groups = screen.getAllByRole("radiogroup"); // A medium 1, A medium 2, B medium 1, B medium 2
    await user.click(within(groups[0]).getByRole("radio", { name: "No Growth" }));
    await user.click(within(groups[1]).getByRole("radio", { name: "No Growth" }));
    await user.click(within(groups[2]).getByRole("radio", { name: "No Growth" }));
    expect(save().disabled).toBe(false);
    await user.click(save());

    await waitFor(() => expect(service.saveConfirmatoryReadings).toHaveBeenCalledTimes(1));
    const readings = service.saveConfirmatoryReadings.mock.calls[0][1].readings;
    expect(readings.map((r: { locationPathogenObservationId: number; mediumIndex: number }) => [r.locationPathogenObservationId, r.mediumIndex])).toEqual([[111, 0], [111, 1]]);
    expect(onNext).not.toHaveBeenCalled();
  });

  it("keeps readings typed before a refresh of the session", async () => {
    const user = userEvent.setup();
    const session = sessionWith([start({ media: [{ mediumIndex: 0, materialId: 5, mediaLotId: 31 }] })]);
    const view = renderPanel(session);
    await user.click(await screen.findByRole("button", { name: "2. Plate Observations" }));
    await user.click(within(screen.getAllByRole("radiogroup")[0]).getByRole("radio", { name: "Conf (+)" }));

    view.rerenderWith(sessionWith([start({ media: [{ mediumIndex: 0, materialId: 5, mediaLotId: 31 }] }), start({ incubationId: 2, locationIds: [13] })]));

    await waitFor(() => expect(screen.getAllByRole("radiogroup").length).toBeGreaterThan(0));
    expect((within(screen.getAllByRole("radiogroup")[0]).getByRole("radio", { name: "Conf (+)" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getAllByText("Room C").length).toBeGreaterThan(0);
  });

  it("shows busy state and text on the save button while saving and sends once on a double click", async () => {
    const user = userEvent.setup();
    let finish: (value: PathogenTestingSessionDto) => void = () => undefined;
    service.saveConfirmatoryReadings.mockReturnValue(new Promise<PathogenTestingSessionDto>((resolve) => { finish = resolve; }));
    const session = sessionWith([start({ media: [{ mediumIndex: 0, materialId: 5, mediaLotId: 31 }] })]);
    renderPanel(session);
    await user.click(await screen.findByRole("button", { name: "2. Plate Observations" }));
    for (const r of radio("No Growth")) await user.click(r);

    const save = screen.getAllByRole("button", { name: /Save Readings & Continue/ })[0];
    await user.dblClick(save);

    await waitFor(() => expect(screen.getAllByRole("button", { name: /Saving readings/ })[0].getAttribute("aria-busy")).toBe("true"));
    expect(service.saveConfirmatoryReadings).toHaveBeenCalledTimes(1);
    finish(session);
  });

  it("says an old open start without a list names no locations and does not promise it will close", async () => {
    renderPanel(sessionWith([start({ hasLocationList: false, locationIds: [] })]));

    const text = await screen.findByText(/An earlier confirmatory incubation for this test is still open/);
    expect(text.textContent).not.toMatch(/covering|closes when|-\./);
    expect(text.textContent).toMatch(/Cannot start yet: Room A, Room B, and Room C\./);
    expect((screen.getByRole("button", { name: "Start Confirmatory Incubation" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("leaves a location whose media are all stored out of a new start", async () => {
    const session = sessionWith([start({ isOpen: false, completedAtUtc: "2026-12-21T08:00:00Z", locationIds: [11] })]);
    session.resultMatrix = [{ sampleLocationId: 12, testCode: "PATH", confirmatoryPlates: [plate(0, "NoGrowth")] }] as unknown as PathogenTestingSessionDto["resultMatrix"];
    renderPanel(session);

    // Stored readings exist, so the screen opens on the read-out; the setup is one click away.
    await userEvent.setup().click(await screen.findByRole("button", { name: "Modify Setup" }));
    await screen.findByRole("button", { name: "Start Confirmatory Incubation" });
    expect(screen.queryByText(/Room B \(/)).toBeNull();
    expect(screen.getByText(/Room C \(/)).toBeTruthy();
  });

  it("shows the server's refusal when the test has no confirmatory step configured", async () => {
    const user = userEvent.setup();
    service.startConfirmatorySetup.mockRejectedValue({ response: { data: { message: "Test \"PATH\" has no confirmatory plating step in Test Master." } } });
    renderPanel(sessionWith([]));

    const button = await screen.findByRole("button", { name: "Start Confirmatory Incubation" });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    await user.click(button);

    expect(await screen.findByText(/has no confirmatory plating step in Test Master/)).toBeTruthy();
  });
});

describe("BatchConfirmatoryPlatingPanel round 5", () => {
  const readout = async (user: ReturnType<typeof userEvent.setup>) =>
    user.click(await screen.findByRole("button", { name: "2. Plate Observations" }));
  const storedFor = (ids: number[], observation = "NoGrowth") =>
    ids.map((id) => ({ sampleLocationId: id, testCode: "PATH", confirmatoryPlates: [plate(0, observation)] })) as unknown as PathogenTestingSessionDto["resultMatrix"];

  it("blocks the same medium at two positions inline before sending, and keeps what was chosen", async () => {
    const user = userEvent.setup();
    service.getEligibleConfirmations.mockResolvedValue([twoMedia(11, "Room A")]);
    renderPanel(sessionWith([]));

    // Position 1 starts on lot 31 and position 2 on lot 32: both lots are of the same medium.
    expect(await screen.findByText(/same medium is chosen for more than one position\. Choose a lot of a different medium for position 2/)).toBeTruthy();
    const button = screen.getByRole("button", { name: "Start Confirmatory Incubation" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(service.startConfirmatorySetup).not.toHaveBeenCalled();

    // The first choice is still there; choosing a lot of another medium for position 2 clears the message.
    await user.click(screen.getAllByRole("combobox", { name: /Confirmatory Medium 2 Lot/ })[0]);
    await user.click(await screen.findByRole("option", { name: /TSA-01/ }));
    await waitFor(() => expect(screen.queryByText(/same medium is chosen/)).toBeNull());
    expect(screen.getByRole("combobox", { name: /Confirmatory Medium 1 Lot/ }).textContent).toMatch(/TSI-01/);
    service.startConfirmatorySetup.mockResolvedValue(sessionWith([start({ locationIds: [11] })]));
    await waitFor(() => expect((screen.getByRole("button", { name: "Start Confirmatory Incubation" }) as HTMLButtonElement).disabled).toBe(false));
    await user.click(screen.getByRole("button", { name: "Start Confirmatory Incubation" }));
    await waitFor(() => expect(service.startConfirmatorySetup).toHaveBeenCalledTimes(1));
    expect(service.startConfirmatorySetup.mock.calls[0][1]).toMatchObject({ mediaMaterialIds: [5, 6], mediaLotIds: [31, 33] });
  });

  it("lists a location with a stored reading that no start covers, together with the locations of a listed start", async () => {
    const user = userEvent.setup();
    const session = sessionWith([start({ media: [{ mediumIndex: 0, materialId: 5, mediaLotId: 31, materialName: "TSI" }] })]);
    session.resultMatrix = storedFor([13]);
    renderPanel(session);
    await readout(user);

    expect(screen.getByText("Room A")).toBeTruthy();
    expect(screen.getByText("Room B")).toBeTruthy();
    expect(screen.getByText("Room C")).toBeTruthy(); // stored reading, no start covers it: still correctable
    expect(screen.queryByText(/not on a confirmatory incubation yet/)).toBeNull();
  });

  it("does not call a fully read location 'not on an incubation yet'", async () => {
    const user = userEvent.setup();
    const session = sessionWith([start({ isOpen: false, completedAtUtc: "2026-12-21T08:00:00Z", locationIds: [11] })]);
    session.resultMatrix = storedFor([12]); // read, but its start's list does not name it
    renderPanel(session);
    await readout(user);

    expect(screen.getByText(/Locations not on a confirmatory incubation yet: Room C\./)).toBeTruthy();
    expect(screen.queryByText(/Room B and Room C|Room C and Room B/)).toBeNull();
  });

  it("clears the biochemical note after a successful save, keeps it after a failed one, and counts it as unsaved input", async () => {
    const user = userEvent.setup();
    const dirty = vi.fn();
    const session = sessionWith([start({ media: [{ mediumIndex: 0, materialId: 5, mediaLotId: 31, materialName: "TSI" }] })]);
    session.resultMatrix = storedFor([11], "GrowthConforming");
    service.saveConfirmatoryReadings.mockRejectedValueOnce({ response: { data: { message: "refused" } } });
    service.saveConfirmatoryReadings.mockResolvedValue(session);
    renderPanel(session, vi.fn(), () => undefined, dirty);
    await readout(user);

    // Nothing typed but a note: the note alone is unsaved input.
    expect(dirty).toHaveBeenLastCalledWith(false);
    await user.type(screen.getByRole("textbox", { name: "Biochemical supporting observation" }), "oxidase positive");
    await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(true));

    // A failed save keeps the note and the typed reading.
    await user.click(within(screen.getAllByRole("radiogroup")[1]).getByRole("radio", { name: "Conf (+)" }));
    await user.click(screen.getAllByRole("button", { name: /Save Readings & Continue/ })[0]);
    expect(await screen.findByText("refused")).toBeTruthy();
    expect((screen.getByRole("textbox", { name: "Biochemical supporting observation" }) as HTMLTextAreaElement).value).toBe("oxidase positive");

    // The next save succeeds with the note, and the note is gone afterwards.
    await user.click(screen.getAllByRole("button", { name: /Save Readings & Continue/ })[0]);
    await waitFor(() => expect(service.saveConfirmatoryReadings).toHaveBeenCalledTimes(2));
    expect(service.saveConfirmatoryReadings.mock.calls[1][1].biochemicalComment).toBe("oxidase positive");
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Biochemical supporting observation" }) as HTMLTextAreaElement).value).toBe(""));

    // A later save does not send the old note again.
    await user.click(within(screen.getAllByRole("radiogroup")[1]).getByRole("radio", { name: "No Growth" }));
    await user.click(screen.getAllByRole("button", { name: /Save Readings & Continue/ })[0]);
    await waitFor(() => expect(service.saveConfirmatoryReadings).toHaveBeenCalledTimes(3));
    expect(service.saveConfirmatoryReadings.mock.calls[2][1].biochemicalComment).toBeUndefined();
  });

  it("offers the setup after a save from the state the save returned, when that save closed the start and a location waits", async () => {
    const user = userEvent.setup();
    const before = sessionWith([start({ media: [{ mediumIndex: 0, materialId: 5, mediaLotId: 31, materialName: "TSI" }] })]);
    const after = sessionWith([start({ isOpen: false, completedAtUtc: "2026-12-21T09:00:00Z", media: [{ mediumIndex: 0, materialId: 5, mediaLotId: 31, materialName: "TSI" }] })]);
    after.resultMatrix = storedFor([11, 12]);
    service.saveConfirmatoryReadings.mockResolvedValue(after);
    const view = renderPanel(before);
    await readout(user);
    for (const group of screen.getAllByRole("radiogroup")) await user.click(within(group).getByRole("radio", { name: "No Growth" }));

    await user.click(screen.getAllByRole("button", { name: /Save Readings & Continue/ })[0]);

    // Room C is waiting and the returned state has no open start: the setup is offered, not the read-out.
    expect(await screen.findByRole("button", { name: "Start Confirmatory Incubation" })).toBeTruthy();
    view.rerenderWith(after);
    await waitFor(() => expect((screen.getByRole("button", { name: "Start Confirmatory Incubation" }) as HTMLButtonElement).disabled).toBe(false));
  });

  it("shows the medium as text on every row, from the name the server sent", async () => {
    const user = userEvent.setup();
    const session = sessionWith([start({ media: [{ mediumIndex: 0, materialId: 77, mediaLotId: 31, materialName: "Expired TSA" }] })]);
    renderPanel(session);
    await readout(user);

    expect(screen.getAllByText("Medium 1: Expired TSA").length).toBe(2); // one visible line per row, not only a label
  });

  it("uses the material of an old start's own lot for a one-medium test, with the server's name", async () => {
    const user = userEvent.setup();
    const session = sessionWith([start({ hasLocationList: false, locationIds: [], lotMaterialId: 88, lotMaterialName: "Used-up TSI" })]);
    service.saveConfirmatoryReadings.mockResolvedValue(session);
    renderPanel(session);
    await readout(user);

    expect(screen.getAllByText("Medium 1: Used-up TSI").length).toBe(3);
    await user.click(within(screen.getAllByRole("radiogroup")[0]).getByRole("radio", { name: "No Growth" }));
    await user.click(screen.getAllByRole("button", { name: /Save Readings & Continue/ })[0]);
    await waitFor(() => expect(service.saveConfirmatoryReadings).toHaveBeenCalledTimes(1));
    expect(service.saveConfirmatoryReadings.mock.calls[0][1].readings[0]).toMatchObject({ materialId: 88 });
  });

  it("asks the analyst to choose each medium of an old start with several media and never preselects one", async () => {
    const user = userEvent.setup();
    service.getEligibleConfirmations.mockResolvedValue([twoMedia(11, "Room A")]);
    const session = sessionWith([start({ hasLocationList: false, locationIds: [] })]);
    service.saveConfirmatoryReadings.mockResolvedValue(session);
    renderPanel(session);
    await readout(user);

    const first = await screen.findByRole("combobox", { name: /Medium 1 of PATH/ });
    expect(first.textContent?.replace(/\u200b/g, "")).toBe("");
    for (const group of screen.getAllByRole("radiogroup")) await user.click(within(group).getByRole("radio", { name: "No Growth" }));
    expect((screen.getAllByRole("button", { name: /Save Readings & Continue/ })[0] as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/medium of a reading is not recorded/)).toBeTruthy();

    await user.click(first);
    await user.click(await screen.findByRole("option", { name: "TSI" }));
    await user.click(screen.getByRole("combobox", { name: /Medium 2 of PATH/ }));
    await user.click(await screen.findByRole("option", { name: "TSA" }));
    await user.click(screen.getAllByRole("button", { name: /Save Readings & Continue/ })[0]);

    await waitFor(() => expect(service.saveConfirmatoryReadings).toHaveBeenCalledTimes(1));
    expect(service.saveConfirmatoryReadings.mock.calls[0][1].readings).toEqual([
      { locationPathogenObservationId: 111, mediumIndex: 0, materialId: 5, observation: "NoGrowth" },
      { locationPathogenObservationId: 111, mediumIndex: 1, materialId: 6, observation: "NoGrowth" }
    ]);
  });

  it("says why nothing can be started when an open start covers every eligible location", async () => {
    renderPanel(sessionWith([start({ locationIds: [11, 12, 13] })]));

    expect(await screen.findByText(/already on the open confirmatory incubation/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Start Confirmatory Incubation" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("hides the old success message when a new start begins, and two clicks in one tick send one start", async () => {
    const user = userEvent.setup();
    let finish: (value: PathogenTestingSessionDto) => void = () => undefined;
    const closed = sessionWith([start({ isOpen: false, completedAtUtc: "2026-12-21T08:00:00Z", locationIds: [11] })]);
    service.startConfirmatorySetup.mockResolvedValueOnce(closed);
    service.startConfirmatorySetup.mockReturnValueOnce(new Promise<PathogenTestingSessionDto>((resolve) => { finish = resolve; }));
    renderPanel(closed);

    // The first start succeeds and says so.
    const first = await screen.findByRole("button", { name: "Start Confirmatory Incubation" });
    await waitFor(() => expect((first as HTMLButtonElement).disabled).toBe(false));
    await user.click(first);
    expect(await screen.findByText(/Confirmatory records and agreement evaluation updated successfully/)).toBeTruthy();

    // A second start begins: the old message goes at once, and two clicks within one tick are one request.
    await user.click(screen.getByRole("button", { name: "Modify Setup" }));
    const second = await screen.findByRole("button", { name: "Start Confirmatory Incubation" });
    await waitFor(() => expect((second as HTMLButtonElement).disabled).toBe(false));
    act(() => { second.click(); second.click(); });

    await waitFor(() => expect(service.startConfirmatorySetup).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/Confirmatory records and agreement evaluation updated successfully/)).toBeNull();
    finish(closed);
    await waitFor(() => expect(service.startConfirmatorySetup).toHaveBeenCalledTimes(2));
  });

  it("gives every row its own key and a header as wide as the widest row when tests need different numbers of media", async () => {
    const user = userEvent.setup();
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const second = { ...twoMedia(11, "Room A"), testOrderId: 10, testCode: "OTHER", testDisplayName: "Other", primaryObservationId: 211 };
    service.getEligibleConfirmations.mockResolvedValue([eligible(11, "Room A"), second]);
    const session = {
      sampleId: 1, resultMatrix: [],
      assignedTests: [
        { testOrderId: 9, testCode: "PATH", displayName: "Pathogen", steps: [], confirmatoryStarts: [start({ hasLocationList: false, locationIds: [] })] },
        { testOrderId: 10, testCode: "OTHER", displayName: "Other", steps: [], confirmatoryStarts: [start({ incubationId: 2, hasLocationList: false, locationIds: [] })] }
      ]
    } as unknown as PathogenTestingSessionDto;
    renderPanel(session);
    await readout(user);

    expect(screen.getAllByText("Room A").length).toBe(2);
    expect(screen.getAllByRole("columnheader", { name: /Confirmatory Medium #/ }).length).toBe(2);
    expect(errors.mock.calls.some((call) => String(call[0]).includes("same key"))).toBe(false);
    errors.mockRestore();
  });
});

describe("BatchConfirmatoryPlatingPanel round 6", () => {
  const readout = async (user: ReturnType<typeof userEvent.setup>) =>
    user.click(await screen.findByRole("button", { name: "2. Plate Observations" }));
  const setupOf = async (user: ReturnType<typeof userEvent.setup>) =>
    user.click(await screen.findByRole("button", { name: "1. Shared Media Setup" }));
  const withPlates = (session: PathogenTestingSessionDto, rows: { id: number; testCode?: string; plates: ReturnType<typeof plate>[] }[]) => {
    session.resultMatrix = rows.map((r) => ({ sampleLocationId: r.id, testCode: r.testCode ?? "PATH", confirmatoryPlates: r.plates })) as unknown as PathogenTestingSessionDto["resultMatrix"];
    return session;
  };
  const twoSaved = [{ mediumIndex: 0, materialId: 5, mediaLotId: 31, materialName: "TSI" }, { mediumIndex: 1, materialId: 6, mediaLotId: 33, materialName: "TSA" }];

  // The count of a location follows the start that covers it (the server sends it per location); a new start uses the configured count.
  it("shows two media for locations whose start saved two although the test now asks for one, and one lot choice for a new start", async () => {
    const user = userEvent.setup();
    service.getEligibleConfirmations.mockResolvedValue([twoMedia(11, "Room A"), twoMedia(12, "Room B"), eligible(13, "Room C")]);
    const session = sessionWith([start({ media: twoSaved })]);
    service.saveConfirmatoryReadings.mockResolvedValue(session);
    renderPanel(session);
    await setupOf(user);

    expect(screen.getAllByRole("combobox", { name: /Confirmatory Medium \d Lot/ }).length).toBe(1); // Room C: configured count 1
    await readout(user);
    expect(screen.getAllByRole("radiogroup").length).toBe(4); // A and B, two media each
    const save = () => screen.getAllByRole("button", { name: /Save Readings & Continue/ })[0] as HTMLButtonElement;
    await user.click(within(screen.getAllByRole("radiogroup")[0]).getByRole("radio", { name: "No Growth" }));
    expect(save().disabled).toBe(true); // medium 1 alone does not decide
    await user.click(within(screen.getAllByRole("radiogroup")[1]).getByRole("radio", { name: "No Growth" }));
    expect(save().disabled).toBe(false);
    await user.click(save());
    await waitFor(() => expect(service.saveConfirmatoryReadings).toHaveBeenCalledTimes(1));
    expect(service.saveConfirmatoryReadings.mock.calls[0][1].readings.map((r: { mediumIndex: number }) => r.mediumIndex)).toEqual([0, 1]);
  });

  it("shows one medium for locations whose start saved one although the test now asks for two, and two lot choices for a new start", async () => {
    const user = userEvent.setup();
    service.getEligibleConfirmations.mockResolvedValue([eligible(11, "Room A"), eligible(12, "Room B"), twoMedia(13, "Room C")]);
    const session = sessionWith([start({ media: [twoSaved[0]] })]);
    service.saveConfirmatoryReadings.mockResolvedValue(session);
    renderPanel(session);
    await setupOf(user);

    expect(screen.getAllByRole("combobox", { name: /Confirmatory Medium \d Lot/ }).length).toBe(2); // Room C: configured count 2
    await readout(user);
    expect(screen.getAllByRole("radiogroup").length).toBe(2); // A and B, one medium each
    await user.click(within(screen.getAllByRole("radiogroup")[0]).getByRole("radio", { name: "Conf (+)" }));
    const save = screen.getAllByRole("button", { name: /Save Readings & Continue/ })[0] as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    await user.click(save);
    await waitFor(() => expect(service.saveConfirmatoryReadings).toHaveBeenCalledTimes(1));
    expect(service.saveConfirmatoryReadings.mock.calls[0][1].readings).toEqual([
      { locationPathogenObservationId: 111, mediumIndex: 0, materialId: 5, observation: "GrowthConforming" }
    ]);
  });

  it.each([
    { from: 2, to: 1 },
    { from: 1, to: 2 }
  ])("follows a media count that changes from $from to $to while the setup is open", async ({ from, to }) => {
    const user = userEvent.setup();
    const roomC = (count: number) => (count === 2 ? twoMedia(13, "Room C") : eligible(13, "Room C"));
    const closed = sessionWith([start({ isOpen: false, completedAtUtc: "2026-12-21T08:00:00Z", locationIds: [11, 12] })]);
    service.getEligibleConfirmations.mockResolvedValue([roomC(from)]);
    service.startConfirmatorySetup.mockResolvedValue(closed);
    const view = renderPanel(closed);
    await setupOf(user);
    const lots = () => screen.getAllByRole("combobox", { name: /Confirmatory Medium \d Lot/ });
    await waitFor(() => expect(lots().length).toBe(from));

    service.getEligibleConfirmations.mockResolvedValue([roomC(to)]);
    view.rerenderWith({ ...closed, resultMatrix: [] }); // a new result matrix (as after a save) reloads the list
    await waitFor(() => expect(lots().length).toBe(to));

    const startButton = screen.getByRole("button", { name: "Start Confirmatory Incubation" }) as HTMLButtonElement;
    await user.click(startButton);
    if (to === 1) {
      // The second lot is gone with its field: it neither blocks the start nor travels with it.
      await waitFor(() => expect(service.startConfirmatorySetup).toHaveBeenCalledTimes(1));
      expect(service.startConfirmatorySetup.mock.calls[0][1].mediaLotIds).toHaveLength(1);
    } else {
      // The new position is empty, so nothing is sent until a lot is chosen for it.
      expect(service.startConfirmatorySetup).not.toHaveBeenCalled();
    }
  });

  it("clears the lots and start time of the test after a successful start, so the next group does not inherit them", async () => {
    const user = userEvent.setup();
    const closed = sessionWith([start({ isOpen: false, completedAtUtc: "2026-12-21T08:00:00Z", locationIds: [11] })]);
    service.startConfirmatorySetup.mockResolvedValue(closed);
    renderPanel(closed);

    const lot = await screen.findByRole("combobox", { name: /Confirmatory Medium 1 Lot/ });
    await waitFor(() => expect(lot.textContent).toMatch(/TSI-01/));
    await user.click(lot);
    await user.click(await screen.findByRole("option", { name: /TSI-02/ }));
    const time = screen.getByLabelText(/Actual Incubation Start Time/) as HTMLInputElement;
    await user.clear(time);
    await user.type(time, "2026-01-02T03:04");
    expect(time.value).toBe("2026-01-02T03:04");

    await user.click(screen.getByRole("button", { name: "Start Confirmatory Incubation" }));
    await waitFor(() => expect(service.startConfirmatorySetup).toHaveBeenCalledTimes(1));
    expect(service.startConfirmatorySetup.mock.calls[0][1].mediaLotIds).toEqual([32]);
    await user.click(await screen.findByRole("button", { name: "Modify Setup" }));

    await waitFor(() => expect((screen.getByLabelText(/Actual Incubation Start Time/) as HTMLInputElement).value).not.toBe("2026-01-02T03:04"));
    expect(screen.getByRole("combobox", { name: /Confirmatory Medium 1 Lot/ }).textContent).toMatch(/TSI-01/);
  });

  it("keeps the lots and start time that were typed when the start is refused", async () => {
    const user = userEvent.setup();
    service.startConfirmatorySetup.mockRejectedValue({ response: { data: { message: "The incubator is out of calibration." } } });
    renderPanel(sessionWith([]));

    const lot = await screen.findByRole("combobox", { name: /Confirmatory Medium 1 Lot/ });
    await waitFor(() => expect(lot.textContent).toMatch(/TSI-01/));
    await user.click(lot);
    await user.click(await screen.findByRole("option", { name: /TSI-02/ }));
    const time = screen.getByLabelText(/Actual Incubation Start Time/) as HTMLInputElement;
    await user.clear(time);
    await user.type(time, "2026-01-02T03:04");
    await user.click(screen.getByRole("button", { name: "Start Confirmatory Incubation" }));

    expect(await screen.findByText("The incubator is out of calibration.")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: /Confirmatory Medium 1 Lot/ }).textContent).toMatch(/TSI-02/);
    expect((screen.getByLabelText(/Actual Incubation Start Time/) as HTMLInputElement).value).toBe("2026-01-02T03:04");
  });

  it("offers a picker for the medium of a stored-plate location with no start when the test has two media", async () => {
    const user = userEvent.setup();
    service.getEligibleConfirmations.mockResolvedValue([twoMedia(11, "Room A")]);
    const session = withPlates(sessionWith([]), [{ id: 11, plates: [plate(0, "NoGrowth", 5)] }]);
    service.saveConfirmatoryReadings.mockResolvedValue(session);
    renderPanel(session);

    // Medium 1 is stored (it keeps its own medium); medium 2 has no start to say which medium it is, so it is chosen here.
    expect(screen.queryByRole("combobox", { name: /Medium 1 of PATH/ })).toBeNull();
    const picker = await screen.findByRole("combobox", { name: /Medium 2 of PATH/ });
    expect(picker.textContent?.replace(/\u200b/g, "")).toBe("");
    await user.click(within(screen.getAllByRole("radiogroup")[1]).getByRole("radio", { name: "No Growth" }));
    expect((screen.getAllByRole("button", { name: /Save Readings & Continue/ })[0] as HTMLButtonElement).disabled).toBe(true);
    await user.click(picker);
    await user.click(await screen.findByRole("option", { name: "TSA" }));
    await user.click(screen.getAllByRole("button", { name: /Save Readings & Continue/ })[0]);

    await waitFor(() => expect(service.saveConfirmatoryReadings).toHaveBeenCalledTimes(1));
    expect(service.saveConfirmatoryReadings.mock.calls[0][1].readings).toEqual([
      { locationPathogenObservationId: 111, mediumIndex: 1, materialId: 6, observation: "NoGrowth" }
    ]);
  });

  it("counts a note typed without a reading as unsaved and says why Save is off", async () => {
    const user = userEvent.setup();
    const dirty = vi.fn();
    const session = withPlates(sessionWith([start({ locationIds: [11], media: [twoSaved[0]] })]), [{ id: 11, plates: [plate(0, "GrowthConforming", 5)] }]);
    renderPanel(session, vi.fn(), () => undefined, dirty);
    await readout(user);

    await user.type(await screen.findByRole("textbox", { name: "Biochemical supporting observation" }), "oxidase positive");

    await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(true));
    expect((screen.getAllByRole("button", { name: /Save Readings & Continue/ })[0] as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/The note is saved together with a reading/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Save Readings & Continue/ })[0].getAttribute("aria-describedby")).toBe("confirmatory-save-why");
  });

  it("offers the setup for the test whose start closed, even when another tab is active", async () => {
    const user = userEvent.setup();
    const other = (id: number, name: string): EligibleLocationForConfirmationDto => ({ ...eligible(id, name), testOrderId: 10, testCode: "OTHER", testDisplayName: "Other", primaryObservationId: id + 200 });
    service.getEligibleConfirmations.mockResolvedValue([eligible(11, "Room A"), other(11, "Room A"), other(12, "Room B")]);
    const tests = (otherStart: ConfirmatoryStartDto) => [
      { testOrderId: 9, testCode: "PATH", displayName: "Pathogen", steps: [], confirmatoryStarts: [start({ locationIds: [11], media: [twoSaved[0]] })] },
      { testOrderId: 10, testCode: "OTHER", displayName: "Other", steps: [], confirmatoryStarts: [otherStart] }
    ];
    const before = { sampleId: 1, resultMatrix: [], assignedTests: tests(start({ incubationId: 2, locationIds: [11], media: [twoSaved[0]] })) } as unknown as PathogenTestingSessionDto;
    const after = {
      sampleId: 1,
      resultMatrix: [{ sampleLocationId: 11, testCode: "OTHER", confirmatoryPlates: [plate(0, "NoGrowth", 5)] }],
      assignedTests: tests(start({ incubationId: 2, isOpen: false, completedAtUtc: "2026-12-21T09:00:00Z", locationIds: [11], media: [twoSaved[0]] }))
    } as unknown as PathogenTestingSessionDto;
    service.saveConfirmatoryReadings.mockResolvedValue(after);
    const view = renderPanel(before);
    await readout(user);
    // Read the OTHER test's Room A only (the PATH tab is the active one).
    const groups = screen.getAllByRole("radiogroup");
    await user.click(within(groups[1]).getByRole("radio", { name: "No Growth" }));
    await user.click(screen.getAllByRole("button", { name: /Save Readings & Continue/ })[0]);
    view.rerenderWith(after);

    const tab = await screen.findByRole("tab", { name: /Other/ });
    await waitFor(() => expect(tab.getAttribute("aria-selected")).toBe("true"));
    await waitFor(() => expect((screen.getByRole("button", { name: "Start Confirmatory Incubation" }) as HTMLButtonElement).disabled).toBe(false));
  });

  it("names every radio group by location, test and medium, and marks the phase buttons as pressed", async () => {
    const user = userEvent.setup();
    const session = sessionWith([start({ media: [twoSaved[0]] })]);
    renderPanel(session);

    expect((await screen.findByRole("button", { name: "1. Shared Media Setup" })).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "2. Plate Observations" }).getAttribute("aria-pressed")).toBe("false");
    await readout(user);
    expect(screen.getByRole("button", { name: "2. Plate Observations" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("radiogroup", { name: "Room A, Pathogen: Medium 1: TSI" })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Room B, Pathogen: Medium 1: TSI" })).toBeTruthy();
    expect(screen.getByRole("table", { name: "Confirmatory plate readings by location and medium" })).toBeTruthy();
    expect(screen.getByRole("rowheader", { name: /Room A/ })).toBeTruthy();
  });

  it("labels the test tabs in the setup and leaves them out of the read-out, where they do nothing", async () => {
    const user = userEvent.setup();
    const other = { ...eligible(11, "Room A"), testOrderId: 10, testCode: "OTHER", testDisplayName: "Other", primaryObservationId: 211 };
    service.getEligibleConfirmations.mockResolvedValue([eligible(11, "Room A"), other]);
    renderPanel(sessionWith([]));

    expect(await screen.findByRole("tablist", { name: "Tests with locations to confirm" })).toBeTruthy();
    await readout(user);
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("links the blocked Start button to the duplicate-medium message", async () => {
    service.getEligibleConfirmations.mockResolvedValue([twoMedia(11, "Room A")]);
    const view = render(panelOf(sessionWith([])));

    // Both default lots are of one medium, so Start is blocked and the button points at the reason.
    const startButton = await within(view.container).findByRole("button", { name: "Start Confirmatory Incubation" });
    await waitFor(() => expect(startButton.getAttribute("aria-describedby")).toBeTruthy());
    const reason = startButton.getAttribute("aria-describedby");
    expect(view.container.querySelector(`#${reason}`)?.textContent).toMatch(/same medium is chosen for more than one position/);
  });

  it("makes the inconclusive explanation reachable by keyboard", async () => {
    const user = userEvent.setup();
    service.getEligibleConfirmations.mockResolvedValue([twoMedia(11, "Room A")]);
    const session = withPlates(sessionWith([start({ locationIds: [11], media: twoSaved })]), [
      { id: 11, plates: [plate(0, "GrowthConforming", 5), { ...plate(1, "NoGrowth", 6), id: 9 }] }
    ]);
    renderPanel(session);
    await readout(user);

    for (let i = 0; i < 80 && !document.activeElement?.textContent?.includes("Inconclusive"); i++) await user.tab();
    expect(document.activeElement?.textContent).toMatch(/Inconclusive/);
    const described = document.activeElement?.getAttribute("aria-describedby");
    expect(described).toBeTruthy();
    expect(document.getElementById(described ?? "")?.textContent).toMatch(/Media observations disagree across plates/);
  });

  it("shows one old start and one listed start of the same order: each location takes the medium of its own start", async () => {
    const user = userEvent.setup();
    const session = sessionWith([
      start({ incubationId: 1, hasLocationList: false, locationIds: [], lotMaterialId: 88, lotMaterialName: "Old TSI" }),
      start({ incubationId: 2, locationIds: [11], media: [{ mediumIndex: 0, materialId: 6, mediaLotId: 33, materialName: "Listed TSA" }] })
    ]);
    renderPanel(session);
    await readout(user);

    expect(screen.getAllByText("Medium 1: Listed TSA").length).toBe(1); // Room A
    expect(screen.getAllByText("Medium 1: Old TSI").length).toBe(2); // Rooms B and C
  });

  it("leaves the picker of every test with an old start empty, also for the test that is not on the active tab, and fills its choices from the lots that arrive", async () => {
    const user = userEvent.setup();
    const otherTwo = (id: number, name: string): EligibleLocationForConfirmationDto => ({ ...twoMedia(id, name), testOrderId: 10, testCode: "OTHER", testDisplayName: "Other", primaryObservationId: id + 200 });
    service.getEligibleConfirmations.mockResolvedValue([twoMedia(11, "Room A"), otherTwo(11, "Room A")]);
    const session = {
      sampleId: 1, resultMatrix: [],
      assignedTests: [
        { testOrderId: 9, testCode: "PATH", displayName: "Pathogen", steps: [], confirmatoryStarts: [start({ hasLocationList: false, locationIds: [] })] },
        { testOrderId: 10, testCode: "OTHER", displayName: "Other", steps: [], confirmatoryStarts: [start({ incubationId: 2, hasLocationList: false, locationIds: [] })] }
      ]
    } as unknown as PathogenTestingSessionDto;
    renderPanel(session);
    await readout(user);

    for (const name of [/Medium 1 of PATH/, /Medium 2 of PATH/, /Medium 1 of OTHER/, /Medium 2 of OTHER/]) {
      const picker = await screen.findByRole("combobox", { name });
      expect(picker.textContent?.replace(/\u200b/g, "")).toBe("");
    }
    await user.click(screen.getByRole("combobox", { name: /Medium 2 of OTHER/ }));
    expect(await screen.findByRole("option", { name: "TSI" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "TSA" })).toBeTruthy();
  });
});
