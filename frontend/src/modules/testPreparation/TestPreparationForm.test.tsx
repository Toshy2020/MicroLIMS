import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../../contexts/AuthContext";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { TestPreparationForm } from "./TestPreparationForm";

vi.mock("../../services/signatureMeaningService", () => ({
  getSignatureMeanings: vi.fn().mockResolvedValue({ PreparationConfirmed: "Recorded PreparationConfirmed" })
}));

const svc = vi.hoisted(() => ({ prepare: vi.fn(), getLotOptionsForMaster: vi.fn() }));
vi.mock("./services/SamplePreparationService", () => ({ SamplePreparationService: svc }));
vi.mock("../../services/masterDataOptions", () => ({
  masterDataOptions: { getMediaProducts: vi.fn().mockResolvedValue([{ id: 5, name: "TSB", code: "TSB", isActive: true }]) }
}));
vi.mock("../laboratoryConfiguration/masterDataSimple/services/SolutionMasterService", () => ({
  SolutionMasterService: { getAll: vi.fn().mockResolvedValue([{ id: 11, name: "Saline", type: "Diluent", isActive: true }]) }
}));
vi.mock("../laboratoryConfiguration/masterDataSimple/services/MaterialMasterService", () => ({
  MaterialMasterService: { getAll: vi.fn().mockResolvedValue([]) }
}));

const lotGroup = (source: string, id: number, code: string) => ({
  source, name: "x", lotRequired: true,
  options: [{ id, code, expiresAt: null, usable: true, reason: null }]
});

beforeEach(() => {
  localStorage.clear();
  svc.prepare.mockReset().mockResolvedValue({});
  svc.getLotOptionsForMaster.mockReset().mockImplementation((source: string, id: number) =>
    Promise.resolve(source === "MediaProduct" ? lotGroup(source, 301, "MD-301") : lotGroup(source, 302, `SP-${id}`)));
});
afterEach(cleanup);

async function pick(name: RegExp, option: RegExp) {
  await waitFor(() => expect(screen.getByRole("combobox", { name }).getAttribute("aria-disabled")).not.toBe("true"));
  await userEvent.click(screen.getByRole("combobox", { name }));
  await userEvent.click(await screen.findByRole("option", { name: option }));
}

describe("TestPreparationForm manual first entry", () => {
  it("picks source, master and lot for the diluent; the neutralizer contained in the medium needs no lot", async () => {
    render(<MemoryRouter><AuthProvider><PinnedLightTheme><TestPreparationForm sample={{ sampleId: 42, category: "RawMaterial" }} onSaved={vi.fn()} /></PinnedLightTheme></AuthProvider></MemoryRouter>);
    await userEvent.type(screen.getByLabelText(/Sample Amount/), "10");

    await pick(/Diluent source/, /Solution recipe/);
    await pick(/^Diluent$/, /Saline/);
    await waitFor(() => expect(svc.getLotOptionsForMaster).toHaveBeenCalledWith("SolutionRecipe", 11));
    await pick(/Neutralizer source/, /Contained in the medium/);

    const start = screen.getByRole("button", { name: "Start Testing" });
    expect((start as HTMLButtonElement).disabled).toBe(true);
    await pick(/Diluent lot/, /SP-11/);
    expect((start as HTMLButtonElement).disabled).toBe(false);

    await userEvent.click(start);
    const sig = within(await screen.findByRole("dialog", { name: /Electronic signature/ }));
    expect(await sig.findByText("Recorded PreparationConfirmed")).toBeTruthy();
    expect(sig.queryByText("I confirm the preparation steps entered above are the steps performed for this sample, and are correct for this item.")).toBeNull();
    expect(sig.getByText(/standing preparation configuration/)).toBeTruthy();
    expect(sig.getByText("10")).toBeTruthy();
    expect(sig.getByText(/SP-11/)).toBeTruthy();
    await userEvent.type(await sig.findByLabelText(/Password/), "pw");
    await userEvent.click(sig.getByRole("button", { name: "Sign and start" }));
    await waitFor(() => expect(svc.prepare).toHaveBeenCalled());
    const payload = svc.prepare.mock.calls[0][0];
    expect(payload).toMatchObject({
      sampleId: 42, amount: 10, password: "pw",
      diluentSource: "SolutionRecipe", diluentSolutionMasterId: 11, diluentMediaProductId: null, diluentMaterialMasterEntryId: null,
      diluentLotId: 302,
      neutralizerSource: "ContainedInMedium", neutralizerLotId: null
    });
    expect(payload).not.toHaveProperty("diluent");
    expect(payload).not.toHaveProperty("neutralizer");
  });

  it("sends a media product diluent with its lot", async () => {
    render(<MemoryRouter><AuthProvider><PinnedLightTheme><TestPreparationForm sample={{ sampleId: 42, category: "RawMaterial" }} onSaved={vi.fn()} /></PinnedLightTheme></AuthProvider></MemoryRouter>);
    await userEvent.type(screen.getByLabelText(/Sample Amount/), "5");
    await pick(/Diluent source/, /Media product/);
    await pick(/^Diluent$/, /TSB/);
    await pick(/Diluent lot/, /MD-301/);
    await pick(/Neutralizer source/, /Contained in the medium/);
    await userEvent.click(screen.getByRole("button", { name: "Start Testing" }));
    await userEvent.type(await screen.findByLabelText(/Password/), "pw");
    await userEvent.click(screen.getByRole("button", { name: "Sign and start" }));
    await waitFor(() => expect(svc.prepare).toHaveBeenCalled());
    expect(svc.prepare.mock.calls[0][0]).toMatchObject({
      diluentSource: "MediaProduct", diluentMediaProductId: 5, diluentSolutionMasterId: null, diluentLotId: 301
    });
  });
});
