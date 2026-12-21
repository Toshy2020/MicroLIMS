import { ThemeProvider } from "@mui/material/styles";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosHeaders } from "axios";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { evidencePhotoFixture } from "../../components/photos/photoTestFixture";
import { apiClient } from "../../services/apiClient";
import { getTheme } from "../../theme";
import { sample } from "../../theme/printParityFixtures";
import { SampleReportPage } from "./SampleReportPage";

const originalAdapter = apiClient.defaults.adapter;
const originalTitle = document.title;

afterEach(() => {
  cleanup();
  document.title = originalTitle;
  apiClient.defaults.adapter = originalAdapter;
  vi.unstubAllGlobals();
});

it("opens report photos with the dark app palette and app font", async () => {
  const user = userEvent.setup();
  const order = sample.testOrders[1];
  const location = { ...order.locations[0], sampleLocationId: 73 };
  const photo = { ...evidencePhotoFixture, testOrderId: 301, sampleLocationId: 73, countTestReadingId: null };
  const blob = new Blob(["photo"], { type: "image/jpeg" });
  const responses = new Map<string, unknown>([
    ["/samples/251/summary", { data: { ...sample, testOrders: [{ ...order, locations: [location] }] } }],
    ["/archived-records", { data: [] }],
    ["/evidence-photos/sample/251", { data: [photo] }],
    ["/evidence-photos/5/thumb", blob],
    ["/evidence-photos/5/display", blob]
  ]);
  apiClient.defaults.adapter = async (config) => {
    const url = config.url ?? "";
    if (!responses.has(url)) throw new Error(`Unexpected fixture request ${url}`);
    return { config, data: responses.get(url), status: 200, statusText: "OK", headers: new AxiosHeaders() };
  };
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = () => "blob:report-photo";
    static revokeObjectURL = () => {};
  });

  render(
    <ThemeProvider theme={getTheme("dark")}>
      <MemoryRouter initialEntries={["/samples/251/report"]}>
        <Routes><Route path="/samples/:id/report" element={<SampleReportPage />} /></Routes>
      </MemoryRouter>
    </ThemeProvider>
  );

  await user.click(await screen.findByRole("checkbox", { name: "Include photos" }));
  await user.click(screen.getByRole("button", { name: /A-TAMC: Total Aerobic Microbial Count/ }));
  await user.click(await screen.findByRole("button", { name: "View photo Reference plate" }));

  const dialog = await screen.findByRole("dialog", { name: "Reference plate" });
  await within(dialog).findByRole("img", { name: "Reference plate" });
  const download = within(dialog).getByRole("button", { name: "Download original" });
  expect(getComputedStyle(dialog).backgroundColor).toBe("rgb(26, 31, 39)");
  expect(getComputedStyle(download).fontFamily).toBe('"Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif');
  // The viewer is a sibling of the print root, so it never prints with the report.
  expect(dialog.closest(".report-root")).toBeNull();

  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Reference plate" })).toBeNull());
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "View photo Reference plate" }));
});
