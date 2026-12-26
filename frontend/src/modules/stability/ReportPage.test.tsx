import { afterEach, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { stabilityService } from "../../services/stabilityService";
import type { StabilityReport } from "../../services/stabilityService";
import { ReportPage } from "./ReportPage";
import { detail, renderStability, signature } from "./testFixtures";

afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

const emptySnapshot: StabilityReport["snapshot"] = {
  protocol: detail, inventory: [], results: [], trends: {}, deviations: [], investigations: [], attachments: []
};

it("manifests each issued report signature with printed name, UTC time and server meaning", async () => {
  vi.spyOn(stabilityService, "report").mockResolvedValue({
    id: 2, version: 7, issuedAtUtc: signature.signedAtUtc, conclusion: "Supports the assigned shelf life.", conclusionByUserId: 81,
    signatures: [{ ...signature, id: 3, signer: "Sam Section", meaning: "StabilityConclusionSigned", meaningText: "Conclusion signed" }, signature],
    snapshot: emptySnapshot
  });
  renderStability(<ReportPage />, ["Stability.Approve"]);
  expect(await screen.findByText("Rina Read")).toBeTruthy();
  expect(screen.getByText("Sam Section")).toBeTruthy();
  expect(screen.getAllByText("08 Sept 2036, 10:15:00 UTC", { selector: "time" })).toHaveLength(2);
  expect(screen.getByText(/Report approved for issue/u)).toBeTruthy();
  expect(screen.getByText(/Conclusion signed/u)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Approve report" })).toBeNull();
});

it("renders empty states on an uncreated report and locks approval from the conclusion signer", async () => {
  const read = vi.spyOn(stabilityService, "report").mockResolvedValue({
    id: null, version: null, issuedAtUtc: null, conclusion: null, conclusionByUserId: null,
    signatures: [], snapshot: emptySnapshot
  });
  const { unmount } = renderStability(<ReportPage />, ["Stability.View"]);
  for (const emptyText of [
    "No conclusion recorded.",
    "No signatures recorded.",
    "No linked deviations or investigations.",
    "No attachments.",
    "No batches added.",
    "No units have been placed.",
    "No stability results to show."
  ]) {
    expect(await screen.findByText(emptyText)).toBeTruthy();
  }
  unmount();

  read.mockResolvedValue({
    id: 2, version: 4, issuedAtUtc: null, conclusion: "Acceptable.", conclusionByUserId: 12,
    signatures: [{ ...signature, id: 3, signer: "Sam Section", meaning: "StabilityConclusionSigned", meaningText: "Conclusion signed" }],
    snapshot: emptySnapshot
  });
  renderStability(<ReportPage />, ["Stability.Approve"], 12);
  expect(await screen.findByText("A different signer must approve this record.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Approve report" })).toBeNull();
});

it("runs the draft, conclusion signature, and independent approval flow with server meaning text", async () => {
  const user = userEvent.setup();
  const uncreated: StabilityReport = {
    id: null, version: null, issuedAtUtc: null, conclusion: null, conclusionByUserId: null,
    signatures: [], snapshot: emptySnapshot
  };
  const draft: StabilityReport = { ...uncreated, id: 2, version: 3 };
  const concluded: StabilityReport = {
    ...draft, version: 4, conclusion: "All batches meet shelf-life criteria.", conclusionByUserId: 12,
    signatures: [{ ...signature, id: 3, signer: "Sam Section", meaning: "StabilityConclusionSigned", meaningText: "Server conclusion statement" }]
  };
  const issued: StabilityReport = {
    ...concluded, version: 5, issuedAtUtc: signature.signedAtUtc,
    signatures: [...concluded.signatures, signature]
  };

  const read = vi.spyOn(stabilityService, "report").mockResolvedValue(uncreated);
  const create = vi.spyOn(stabilityService, "createReport").mockImplementation(async () => {
    read.mockResolvedValue(draft);
    return draft;
  });
  const signConclusion = vi.spyOn(stabilityService, "signConclusion").mockImplementation(async () => {
    read.mockResolvedValue(concluded);
    return concluded;
  });
  const approveReport = vi.spyOn(stabilityService, "approveReport").mockImplementation(async () => {
    read.mockResolvedValue(issued);
    return issued;
  });

  const { unmount } = renderStability(<ReportPage />, ["Stability.Manage"], 12);
  await user.click(await screen.findByRole("button", { name: "Create report draft" }));
  expect(create).toHaveBeenCalledWith(42, 19);

  await user.click(await screen.findByRole("button", { name: "Sign conclusion" }));
  let dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("Server conclusion statement")).toBeTruthy();
  await user.type(within(dialog).getByLabelText("Conclusion", { exact: false }), "All batches meet shelf-life criteria.");
  await user.type(within(dialog).getByLabelText("Password", { exact: false }), "sec-secret");
  await user.click(within(dialog).getByRole("button", { name: "Sign" }));
  expect(signConclusion).toHaveBeenCalledWith(42, 3, "All batches meet shelf-life criteria.", "sec-secret");
  unmount();

  renderStability(<ReportPage />, ["Stability.Approve"], 99);
  await user.click(await screen.findByRole("button", { name: "Approve report" }));
  dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("Server report approval statement")).toBeTruthy();
  await user.type(within(dialog).getByLabelText("Password", { exact: false }), "rd-secret");
  await user.click(within(dialog).getByRole("button", { name: "Sign" }));
  expect(approveReport).toHaveBeenCalledWith(42, 4, "rd-secret");
});

it("shows the trend of every test of the signed record without a choice", async () => {
  const trend = (batch: string) => ({
    points: [{ batch, condition: "25/60", months: 0, limitSetId: 4, parameter: null, unit: "%", value: 99 }], limits: []
  });
  vi.spyOn(stabilityService, "report").mockResolvedValue({
    id: 2, version: 7, issuedAtUtc: null, conclusion: null, conclusionByUserId: null, signatures: [],
    snapshot: { ...emptySnapshot, trends: { ASSAY: trend("LOT-01"), WATER: trend("LOT-02") } }
  });
  renderStability(<ReportPage />, ["Stability.View"]);
  expect(await screen.findByRole("heading", { name: /ASSAY/u })).toBeTruthy();
  expect(screen.getByRole("heading", { name: /WATER/u })).toBeTruthy();
});

it("shows byte units on attachments, nowrap on linked investigation numbers, and names the protocol in Attach file", async () => {
  const user = userEvent.setup();
  vi.spyOn(stabilityService, "report").mockResolvedValue({
    id: 2, version: 7, issuedAtUtc: null, conclusion: null, conclusionByUserId: null, signatures: [],
    snapshot: {
      ...emptySnapshot,
      deviations: [{ id: 10, number: "DEV-2036-10", title: "Temp excursion" }],
      investigations: [{ id: 11, number: "OOS-2036-11", status: "PhaseOne", conclusion: null }],
      attachments: [{ id: 12, fileName: "chart.pdf", contentType: "application/pdf", sizeBytes: 2048, sha256: "abc123", uploadedAtUtc: signature.signedAtUtc }]
    }
  });
  renderStability(<ReportPage />, ["Stability.View", "Stability.Manage"]);
  expect(await screen.findByText("2048 B")).toBeTruthy();
  expect(getComputedStyle(screen.getByRole("link", { name: "DEV-2036-10" })).whiteSpace).toBe("nowrap");
  expect(getComputedStyle(screen.getByRole("link", { name: "OOS-2036-11" })).whiteSpace).toBe("nowrap");
  await user.click(screen.getByRole("button", { name: "Attach file" }));
  expect(await screen.findByRole("dialog", { name: "Attach file · STB-2036-042" })).toBeTruthy();
});

it("preserves a valid protocol back link and ignores outside or malformed from", async () => {
  const { createMemoryRouter, RouterProvider } = await import("react-router-dom");
  const { render } = await import("@testing-library/react");
  const { PinnedLightTheme } = await import("../../theme/PinnedLightTheme");
  const { AuthProvider } = await import("../../contexts/AuthContext");
  vi.spyOn(stabilityService, "report").mockResolvedValue({
    id: 2, version: 7, issuedAtUtc: null, conclusion: null, conclusionByUserId: null, signatures: [],
    snapshot: emptySnapshot
  });
  localStorage.setItem("microlims_permissions", JSON.stringify(["Stability.View"]));
  localStorage.setItem("microlims_user_id", "12");
  const validFrom = "/stability/studies/42?tab=results&batch=4&condition=3";
  const goodRouter = createMemoryRouter([
    { path: "/stability/studies/:id/report", element: <ReportPage /> }
  ], { initialEntries: [{ pathname: "/stability/studies/42/report", state: { from: validFrom } }] });
  const goodView = render(<PinnedLightTheme><AuthProvider><RouterProvider router={goodRouter} /></AuthProvider></PinnedLightTheme>);
  expect((await screen.findByRole("link", { name: "Back to protocol" })).getAttribute("href")).toBe(validFrom);
  goodView.unmount();

  for (const bad of ["https://evil.example", "//evil.example/stability/studies/42", "/stability/studies/420", "/stability/studies/42/edit", 99]) {
    const badRouter = createMemoryRouter([
      { path: "/stability/studies/:id/report", element: <ReportPage /> }
    ], { initialEntries: [{ pathname: "/stability/studies/42/report", state: { from: bad } }] });
    const badView = render(<PinnedLightTheme><AuthProvider><RouterProvider router={badRouter} /></AuthProvider></PinnedLightTheme>);
    expect((await screen.findByRole("link", { name: "Back to protocol" })).getAttribute("href")).toBe("/stability/studies/42");
    badView.unmount();
  }
});
