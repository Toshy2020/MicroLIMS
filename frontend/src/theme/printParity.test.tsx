// Print parity guard for physical CoA / report / register output (W5-1.1).
//
// HASHED: for every printable root, the computed color, background-color,
// border-color, font-family, font-size and font-weight of each element (outside
// .no-print), plus the text of record rows and signature blocks (printed name,
// UTC time, meaning), and the full text of the report <style> blocks, including
// their @media print rules. Run under both the light and the dark app theme.
// NOT HASHED: SVG presentation attributes (fill, stroke) are not computed styles
// in jsdom; and @media print rules are not applied by jsdom to sx-only views
// (PrintableTable, EquipmentHistoryPrint). Those two gaps are covered by the
// real-browser PDF comparison in the batch gate, not by this file.
// Non-passing colours (out of limit, rejected, destroyed, superseded) are pinned
// in printParity.nonPassing.test.tsx.
//
// GOVERNANCE: every change to EXPECTED_SNAPSHOT_HASHES, EXPECTED_STYLE_HASHES, or the
// hashes in getTheme.pin.test.ts changes what is printed or what the app theme
// emits. It requires GMP advisor sign-off and a REPORT entry with before/after
// PDFs. Never regenerate a hash to make a failing run pass.
import type { ReactNode } from "react";
import { AxiosHeaders } from "axios";
import { CssBaseline, ThemeProvider } from "@mui/material";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PrintableTable } from "../components/PrintableTable";
import { AuthProvider } from "../contexts/AuthContext";
import { EquipmentHistoryPrint } from "../modules/inventory/equipment/components/EquipmentHistoryPrint";
import { CryovialReportPage } from "../modules/laboratoryConfiguration/cryovials/CryovialReportPage";
import { MediaReportPage } from "../modules/laboratoryConfiguration/media/MediaReportPage";
import { ControlChartTab, presetControlChart } from "../modules/reports/components/controlChart/ControlChartTab";
import { SampleCoaPage } from "../modules/testingWorkspace/SampleCoaPage";
import { SampleReportPage } from "../modules/testingWorkspace/SampleReportPage";
import { apiClient } from "../services/apiClient";
import { signInForTest } from "../services/drafts/draftTestUtils";
import { getTheme } from "./index";
import { chart, cryovial, equipment, media, sample } from "./printParityFixtures";

const originalAdapter = apiClient.defaults.adapter;
const originalTitle = document.title;

beforeEach(() => {
  vi.stubEnv("TZ", "UTC");
  vi.setSystemTime(new Date("2026-12-18T12:00:00Z"));
  signInForTest(51);
  const responses = new Map<string, unknown>([
    ["/samples/251/summary", sample], ["/media/311/summary", media], ["/cryovials/312/summary", cryovial],
    ["/archived-records", []], ["/evidence-photos/sample/251", []],
    ["/reporting/filter-options", { testCodes: ["TEST"], subjectNames: ["Room A"], categories: ["FinishedProduct"] }],
    ["/reporting/control-chart", chart]
  ]);
  apiClient.defaults.adapter = async (config) => {
    const url = config.url ?? "";
    if (!responses.has(url)) throw new Error("Unexpected fixture request " + url);
    return { config, data: { data: responses.get(url) }, status: 200, statusText: "OK", headers: new AxiosHeaders() };
  };
});

afterEach(() => {
  cleanup();
  document.title = originalTitle;
  apiClient.defaults.adapter = originalAdapter;
  localStorage.clear();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

function renderInApp(mode: "light" | "dark", children: ReactNode, path = "/") {
  return render(
    <ThemeProvider theme={getTheme(mode)}>
      <CssBaseline />
      <AuthProvider><MemoryRouter initialEntries={[path]}>{children}</MemoryRouter></AuthProvider>
    </ThemeProvider>
  );
}

const properties = ["color", "background-color", "border-color", "font-family", "font-size", "font-weight"];

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

// Pin each printable element's styles and the full text of each record row, including signers.
function documentSnapshot(root: Element) {
  return [root, ...root.querySelectorAll("*")]
    .filter((element) => !element.closest(".no-print"))
    .map((element) => {
      const style = getComputedStyle(element);
      const text = element.matches("style")
        ? ""
        : element.matches("tr, .signature-card, .coa-sig-block, .timeline-step, [role='row']")
          ? element.textContent
          : Array.from(element.childNodes).filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join("");
      return JSON.stringify([element.localName, ...properties.map((property) => style.getPropertyValue(property)), text?.trim()]);
    }).join("\n");
}

function styleText(root: Element) {
  return Array.from(root.querySelectorAll("style"))
    .map((style) => style.textContent ?? "")
    .join("\n/*---*/\n");
}

const EXPECTED_SNAPSHOT_HASHES: Record<"light" | "dark", Record<string, string>> = {
  light: {
    CoA: "751dec6ce933125eb83d4ccc653ea3c79280808346bb1e07e428711cbd481dd5",
    "Sample report": "2e07e8d8269c81ea991b18169d23ad6e7f73bd6fe54e92177196998f839ff121",
    "Media report": "508153d1e575486ead5d7e9eb3eddaff3315996dcf4f6419042f0fe7051b68d4",
    "Cryovial report": "fff42ee9e1f19c96672c85b2e68071b0a19c094c6860db74815bbff9e783ef1f",
    "Printable table": "a1d2f0b8686c5869c6319546d4291dfe9349273eff9b51c7d89ab66339e47d3b",
    "Equipment history": "6b10e6d1bfd9a10cd6088b05725aedb23969fd337a6ff665163cc3abe50ca9e5",
    "Control chart capture": "c4b0cb534dfda6a42fe87b2a75d239449211bc5cf7e6f32f3987ed71a85673db"
  },
  dark: {
    CoA: "751dec6ce933125eb83d4ccc653ea3c79280808346bb1e07e428711cbd481dd5",
    "Sample report": "2e07e8d8269c81ea991b18169d23ad6e7f73bd6fe54e92177196998f839ff121",
    "Media report": "508153d1e575486ead5d7e9eb3eddaff3315996dcf4f6419042f0fe7051b68d4",
    "Cryovial report": "fff42ee9e1f19c96672c85b2e68071b0a19c094c6860db74815bbff9e783ef1f",
    "Printable table": "a2b122bbeeafabce265fff9ff5f839bd62f091db29d870aa8fc0f150e981abc0",
    "Equipment history": "a82a0999da0078e425466e98005e70c01dc28c3c26058b3cf8199b561d2c2085",
    "Control chart capture": "7d661a3744dade097fbaacaab5f36adb626013d82fafd26611f5540b21b71f0f"
  }
};

const EXPECTED_STYLE_HASHES: Record<string, string> = {
  CoA: "e1a0803c2f253956e6ade88c34857c2b3cbb13039d0a9d524fce4214c7516767",
  "Sample report": "4a034a2787c931584e119cc5df4404a74271d81bfcfdbb0aabfcc6aa1f30ed5a",
  "Media report": "4a034a2787c931584e119cc5df4404a74271d81bfcfdbb0aabfcc6aa1f30ed5a",
  "Cryovial report": "4a034a2787c931584e119cc5df4404a74271d81bfcfdbb0aabfcc6aa1f30ed5a"
};

const pages = [
  { name: "CoA", path: "/samples/251/coa", route: "/samples/:id/coa", view: <SampleCoaPage />, selector: ".coa-root", ready: "Certificate of Analysis" },
  { name: "Sample report", path: "/samples/251/report", route: "/samples/:id/report", view: <SampleReportPage />, selector: ".report-root", ready: "B-251" },
  { name: "Media report", path: "/media/311/report", route: "/media/:id/report", view: <MediaReportPage />, selector: ".report-root", ready: "MEDIA-311" },
  { name: "Cryovial report", path: "/cryovials/312/report", route: "/cryovials/:id/report", view: <CryovialReportPage />, selector: ".report-root", ready: "CRYO-312" }
];

it.each(["light", "dark"] as const)("preserves physical output under the %s app theme", async (mode) => {
  const actualSnapshots: Record<string, string> = {};
  const actualStyles: Record<string, string> = {};

  for (const { name, path, route, view, selector, ready } of pages) {
    const { container, unmount } = renderInApp(mode, <Routes><Route path={route} element={view} /></Routes>, path);
    await screen.findAllByText(ready, { exact: false });
    const root = container.querySelector(selector);
    if (!root) throw new Error("Missing print root for " + name);
    actualSnapshots[name] = await sha256(documentSnapshot(root));
    actualStyles[name] = await sha256(styleText(root));
    unmount();
  }

  const printableTable = renderInApp(mode, (
    <PrintableTable title="Instrument register" rows={[equipment]} getRowId={(row) => row.equipmentId}
      columns={[{ label: "Equipment code", render: (row) => row.equipmentCode }]} />
  ));
  const printableRoot = screen.getByRole("cell", { name: "EQ-001" }).closest(".print-only") ?? printableTable.container;
  actualSnapshots["Printable table"] = await sha256(documentSnapshot(printableRoot));
  printableTable.unmount();

  const equipmentHistory = renderInApp(mode, <EquipmentHistoryPrint history={equipment} year={2026} />);
  actualSnapshots["Equipment history"] = await sha256(documentSnapshot(equipmentHistory.container.children[0]));
  equipmentHistory.unmount();

  presetControlChart({ category: "FinishedProduct", testCode: "TEST", subjectName: "Room A" });
  const { container } = renderInApp(mode, <ControlChartTab />);
  const addChart = await screen.findByRole("button", { name: "Add to report" });
  // Inspect the real offscreen SVG before the paint and canvas capture that jsdom cannot perform.
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
  const user = userEvent.setup();
  await user.click(addChart);
  const capture = await waitFor(() => {
    const root = container.querySelector("[aria-hidden='true'][class*='MuiBox-root']:has(svg.recharts-surface)");
    if (!root) throw new Error("Missing offscreen control chart");
    return root;
  });
  actualSnapshots["Control chart capture"] = await sha256(documentSnapshot(capture));

  expect(Object.keys(actualSnapshots)).toEqual(Object.keys(EXPECTED_SNAPSHOT_HASHES[mode]));
  for (const [name, expectedHash] of Object.entries(EXPECTED_SNAPSHOT_HASHES[mode])) {
    expect(actualSnapshots[name]).toBe(expectedHash);
  }
  expect(Object.keys(actualStyles)).toEqual(Object.keys(EXPECTED_STYLE_HASHES));
  for (const [name, expectedHash] of Object.entries(EXPECTED_STYLE_HASHES)) {
    expect(actualStyles[name]).toBe(expectedHash);
  }
});
