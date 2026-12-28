import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { apiClient } from "../../../services/apiClient";
import { formatDateTimeWithTimeZone } from "../../../utils/formatDate";
import { MediaReportPage } from "./MediaReportPage";
import type { MediaSummary } from "./types/mediaSummaryTypes";

vi.mock("../../../services/apiClient", () => ({
  apiClient: { get: vi.fn() }
}));
const summary: MediaSummary = {
  mediaId: 3,
  lotNumber: "MED-0003",
  mediaClass: "Agar",
  materialName: "Tryptic Soy Agar",
  manufacturerName: "Oxoid",
  manufacturerLot: "OX-1",
  totalWeight: 40,
  totalVolume: "1000 mL",
  autoclaveName: "AC-1",
  autoclaveProgram: "Liquid 121C",
  loadType: "Bottles",
  temperature: 121,
  cycleTime: 15,
  cycleNumber: 12,
  ph: 7.3,
  expiryDate: "2027-01-01T00:00:00Z",
  preparedAt: "2026-10-01T00:00:00Z",
  preparedByName: "Amina Analyst",
  status: "Active",
  approvalStatus: "Approved",
  isReleasedForUse: true,
  approvedByName: "Sami Head",
  approvedAt: "2026-11-17T09:41:07Z",
  additives: [],
  evaluation: null,
  timeline: [],
  signatures: [
    {
      role: "SectionHead",
      printedName: "Sami Head",
      username: "sami",
      meaning: "Approved",
      meaningText: "I approve this media lot.",
      signedAt: "2026-11-17T09:41:07Z",
      comment: null
    }
  ]
};

function renderReport() {
  return render(
    <PinnedLightTheme>
      <MemoryRouter initialEntries={["/media/3/report"]}>
        <Routes>
          <Route path="/media/:id/report" element={<MediaReportPage />} />
        </Routes>
      </MemoryRouter>
    </PinnedLightTheme>
  );
}

beforeEach(() => {
  vi.stubEnv("TZ", "Asia/Tokyo");
  vi.mocked(apiClient.get).mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("MediaReportPage signature times", () => {
  it("renders electronic signature times in UTC under Asia/Tokyo while leaving preparedAt local", async () => {
    expect(formatDateTimeWithTimeZone("2026-11-17T09:41:07Z")).toBe("17 Nov 2026, 18:41 GMT+9");

    vi.mocked(apiClient.get).mockImplementation(async (url) => {
      if (url === "/media/3/summary") return { data: { data: summary } };
      if (url === "/archived-records") return { data: { data: [] } };
      throw new Error(`Unexpected GET ${url}`);
    });
    renderReport();

    expect(await screen.findByText("17 Nov 2026, 09:41 UTC")).toBeTruthy();
    expect(document.querySelector(".header-date")?.textContent).toBe("Prepared 01 Oct 2026, 09:00 GMT+9");
  });
});
