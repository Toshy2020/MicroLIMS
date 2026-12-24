import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiClient } from "../../services/apiClient";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { pinCredentialField, routeApi } from "../credentialField.testUtils";
import { InstrumentDataPanel } from "./InstrumentDataPanel";

const originalAdapter = apiClient.defaults.adapter;

beforeEach(() => {
  // Data loading at the HTTP boundary; the signature-meaning lookup stays real.
  routeApi({
    "get /instrument-data/pending": { data: [{
    ingestVersionId: 42, ingestId: 10, equipmentId: 7, equipmentCode: "HPLC-01", sequenceName: "SEQ-CRED", injectionNumber: 1,
    reportFileName: "cred-export.csv", reportSha256: "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
    receivedAtUtc: "2026-11-28T10:00:00Z", acquiredAtLocalText: "2026-11-28 12:00:00", parserVersion: "format:3:v1", rowCount: 1,
    status: "PendingReview",
  }] },
    "get /instrument-data/42/propose/hplc/55": { data: [{
    rowIndex: 1, sampleName: "FP2611001_Inj1", batch: "B-100", testOrderNumber: null, analyte: "Paracetamol", resultText: "1234.56",
    result: 1234.56, unit: "mAU*s",
    candidates: [{ testOrderId: 101, runSampleId: 501, sampleNumber: "FP2611001", batchNumber: "B-100", testCode: "HPLC-ASSAY", matchReason: "Batch" }],
  }] },
    "get /signature-meanings": { data: {} },
  });
});
afterEach(() => { cleanup(); apiClient.defaults.adapter = originalAdapter; });

it("pins the instrument-data adoption password at current-password with its explicit aria-label, paste and copy intact", async () => {
  const user = userEvent.setup();
  render(<PinnedLightTheme><MemoryRouter>
    <InstrumentDataPanel equipmentId={7} runId={55} runKind="hplc" canOperate onAdopted={vi.fn()} />
  </MemoryRouter></PinnedLightTheme>);
  expect(await screen.findByText("cred-export.csv")).toBeInstanceOf(HTMLElement);
  await user.click(screen.getByRole("button", { name: /review matches/i }));
  const password = await screen.findByLabelText("Signing password to adopt confirmed rows") as HTMLInputElement;
  await pinCredentialField(user, password, {
    type: "password", autocomplete: "current-password", label: "Signing password", name: null, id: null,
    ariaLabel: "Signing password to adopt confirmed rows", required: false,
  });
});
