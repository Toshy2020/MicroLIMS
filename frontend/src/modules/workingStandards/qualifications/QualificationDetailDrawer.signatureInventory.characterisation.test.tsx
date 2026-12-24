import { AxiosHeaders } from "axios";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { AuthProvider } from "../../../contexts/AuthContext";
import { apiClient } from "../../../services/apiClient";
import { signInForTest } from "../../../services/drafts/draftTestUtils";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import type { WorkingStandardQualificationDto } from "../types";
import { QualificationDetailDrawer } from "./QualificationDetailDrawer";

const originalAdapter = apiClient.defaults.adapter;

afterEach(() => {
  apiClient.defaults.adapter = originalAdapter;
  vi.unstubAllEnvs();
  localStorage.clear();
  sessionStorage.clear();
});

const storedMeaning = "I have reviewed the test data and confirm it is complete and accurate.";

function baseQualification(overrides: Partial<WorkingStandardQualificationDto>): WorkingStandardQualificationDto {
  return {
    id: 833, version: 19, code: "WS-REOPEN", kind: "Initial", status: "Reviewed", sectionId: 10,
    materialMasterEntryId: 50, materialMasterCode: "MM-50", materialMasterName: "Reference standard",
    sourceMaterialName: "Source material", sourceBatchNumber: "SOURCE-833",
    passed: true, createdAt: "2026-12-01T08:00:00Z", reviewedAt: "2026-12-03T23:40:00Z",
    reviewedByUserName: "Marian Reed", documents: [], runEvidenceIds: [], signatures: [],
    ...overrides
  };
}

function Host({ id }: { id: number }) {
  const [open, setOpen] = useState(false);
  return <>
    <button onClick={() => setOpen(true)}>Open qualification record</button>
    <QualificationDetailDrawer open={open} qualificationId={id} onClose={() => setOpen(false)} onUpdated={vi.fn()} />
  </>;
}

function serve(id: number, respond: (read: number) => WorkingStandardQualificationDto) {
  const reads: string[] = [];
  apiClient.defaults.adapter = async config => {
    if (config.method !== "get" || config.url !== `/working-standards/qualifications/${id}`) {
      throw new Error(`Unexpected request ${config.method} ${config.url}`);
    }
    reads.push(config.url);
    return { config, status: 200, statusText: "OK", data: { data: respond(reads.length) }, headers: new AxiosHeaders() };
  };
  return reads;
}

it("reopened qualification shows the recorded signer, username, role, UTC time and meaning, not the current name or the viewer's zone", async () => {
  const user = userEvent.setup();
  vi.stubEnv("TZ", "Asia/Tokyo");
  // Proves the viewer zone: 23:40 UTC on 3 Dec is already 4 Dec in Tokyo.
  expect(new Date("2026-12-03T23:40:00Z").toLocaleString("en-GB", { timeZoneName: "short" })).toContain("GMT+9");
  const signature = {
    printedName: "Marian Reed", username: "marian.reed", role: "Reviewer", meaning: "Reviewed",
    meaningText: storedMeaning, signedAt: "2026-12-03T23:40:00Z", comment: null
  };
  const reads = serve(833, read => baseQualification({
    // The workflow field resolves the current name; the signature keeps the name recorded at signing.
    reviewedByUserName: read === 1 ? "Marian Reed" : "Marian Wells",
    signatures: [signature]
  }));
  signInForTest(74);
  render(<PinnedLightTheme><MemoryRouter><AuthProvider><Host id={833} /></AuthProvider></MemoryRouter></PinnedLightTheme>);
  const opener = () => screen.getByRole("button", { name: "Open qualification record" });
  await user.click(opener());
  await screen.findByText(/^Marian Reed/);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(opener()));
  await user.click(opener());
  await waitFor(() => expect(reads).toHaveLength(2));
  const list = within(await screen.findByRole("list", { name: "Recorded signatures" }));
  const item = list.getByText("Signed by:").closest("li") as HTMLElement;
  expect(item.textContent).toBe(
    `Signed by:Marian Reed (@marian.reed, Reviewer)Signed 03 Dec 2026, 23:40 UTCMeaning: ${storedMeaning}`
  );
  expect(screen.queryByText(/Marian Wells/)).toBeNull();
  expect(list.queryByText(/GMT\+9/)).toBeNull();
  expect(screen.queryByText("Signature record unavailable")).toBeNull();
  expect(reads).toEqual(["/working-standards/qualifications/833", "/working-standards/qualifications/833"]);
});

it("a reviewed step with no signature record reads 'Signature record unavailable' and keeps the workflow record apart, without presenting it as a signer", async () => {
  const user = userEvent.setup();
  vi.stubEnv("TZ", "Asia/Tokyo");
  expect(new Date("2026-12-03T23:40:00Z").toLocaleString("en-GB", { timeZoneName: "short" })).toContain("GMT+9");
  serve(834, () => baseQualification({ id: 834, code: "WS-LEGACY", reviewedByUserName: "Marian Wells", signatures: [] }));
  signInForTest(74);
  render(<PinnedLightTheme><MemoryRouter><AuthProvider><Host id={834} /></AuthProvider></MemoryRouter></PinnedLightTheme>);
  await user.click(screen.getByRole("button", { name: "Open qualification record" }));
  const label = await screen.findByText("Reviewed by:");
  expect(label.parentElement?.textContent).toBe(
    "Reviewed by:Signature record unavailableWorkflow record: Marian Wells on 03 Dec 2026, 23:40 UTC"
  );
  expect(screen.queryByText("Signed by:")).toBeNull();
});
