import { afterEach, expect, it, vi } from "vitest";
import { apiClient } from "../../../services/apiClient";
import { SampleSummaryService } from "./SampleSummaryService";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("only includes the photo query parameter in opted-in PDF requests", async () => {
  const get = vi.spyOn(apiClient, "get").mockResolvedValue({ data: new Blob(["pdf"]) });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = vi.fn(() => "blob:summary");
    static revokeObjectURL = vi.fn();
  });
  await SampleSummaryService.exportPdf(77, "R-77");
  await SampleSummaryService.exportPdf(77, "R-77", true);
  expect(get.mock.calls).toEqual([
    ["/samples/77/summary/pdf", { responseType: "blob" }],
    ["/samples/77/summary/pdf?includePhotos=true", { responseType: "blob" }]
  ]);
});
