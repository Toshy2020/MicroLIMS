import { AxiosHeaders } from "axios";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { AuthProvider } from "../../../contexts/AuthContext";
import { apiClient } from "../../../services/apiClient";
import { signInForTest } from "../../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import type { WorkingStandardQualificationDto } from "../types";
import { QualificationDetailDrawer } from "./QualificationDetailDrawer";

it("GMP DEFECT (pinned): reopened qualification shows the current name, viewer-zone time and workflow label", async () => {
  const user = userEvent.setup();
  const qualification: WorkingStandardQualificationDto = {
    id: 833, version: 19, code: "WS-REOPEN", kind: "Initial", status: "Reviewed", sectionId: 10,
    materialMasterEntryId: 50, materialMasterCode: "MM-50", materialMasterName: "Reference standard",
    sourceMaterialName: "Source material", sourceBatchNumber: "SOURCE-833",
    passed: true, createdAt: "2026-12-01T08:00:00Z", reviewedAt: "2026-12-03T23:40:00Z",
    reviewedByUserName: "Marian Reed", documents: [], runEvidenceIds: [],
  };
  // Supply a catalogue statement as an extra DTO field so it is distinguishable from the displayed step.
  const storedMeaning = "I have reviewed the test data and confirm it is complete and accurate.";
  const reads: string[] = [];
  const originalAdapter = apiClient.defaults.adapter;
  const localize = Date.prototype.toLocaleString;
  // Set the test viewer's zone while preserving explicitly requested zones and real Intl formatting.
  const viewerZone = vi.spyOn(Date.prototype, "toLocaleString").mockImplementation(function (
    this: Date, locales, options,
  ) {
    return localize.call(this, locales, { ...options, timeZone: options?.timeZone ?? "Asia/Kolkata" });
  });
  try {
    apiClient.defaults.adapter = async config => {
      if (config.method !== "get" || config.url !== "/working-standards/qualifications/833") {
        throw new Error(`Unexpected request ${config.method} ${config.url}`);
      }
      reads.push(config.url);
      const data = {
        ...qualification, reviewedByUserName: reads.length === 1 ? "Marian Reed" : "Marian Wells",
        meaningText: storedMeaning,
      };
      return { config, status: 200, statusText: "OK", data: { data }, headers: new AxiosHeaders() };
    };
    signInForTest(74);
    function Host() {
      const [open, setOpen] = useState(false);
      return <>
        <button onClick={() => setOpen(true)}>Open qualification record</button>
        <QualificationDetailDrawer open={open} qualificationId={833} onClose={() => setOpen(false)} onUpdated={vi.fn()} />
      </>;
    }
    render(<PinnedLightTheme><MemoryRouter><AuthProvider><Host /></AuthProvider></MemoryRouter></PinnedLightTheme>);
    const opener = () => screen.getByRole("button", { name: "Open qualification record" });
    await user.click(opener());
    await screen.findByText(/^Marian Reed on/);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(opener()));
    await user.click(opener());
    const label = await screen.findByText("Reviewed by:");
    const reopenedRow = () => within(screen.getByText("Reviewed by:").parentElement!);
    expect(label.parentElement?.textContent).toMatch(/Reviewed by:Marian Wells on/);
    expect(reopenedRow().getByText("04 Dec 2026, 05:10 GMT+5:30")).toBeInstanceOf(HTMLElement);
    expect(label.parentElement?.textContent).not.toContain(storedMeaning);
    expect(reads).toEqual(["/working-standards/qualifications/833", "/working-standards/qualifications/833"]);
  } finally {
    viewerZone.mockRestore();
    apiClient.defaults.adapter = originalAdapter;
    localStorage.clear();
    sessionStorage.clear();
  }
});
