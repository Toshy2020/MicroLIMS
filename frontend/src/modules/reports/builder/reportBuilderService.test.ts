import { AxiosError } from "axios";
import { describe, expect, it, vi } from "vitest";
import { apiClient } from "../../../services/apiClient";
import { reportBuilderService, type ReportSpec } from "./reportBuilderService";

vi.mock("../../../services/apiClient", async importOriginal => ({
  ...await importOriginal<typeof import("../../../services/apiClient")>(),
  apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn() }
}));

const spec: ReportSpec = {
  dataset: "results", columns: ["recordedAt"], filters: [], groupBy: [],
  aggregates: [], sort: [], chart: null, includeHistory: false
};

describe("reportBuilderService", () => {
  it("forwards the signal and uses the server result with no preview total", async () => {
    const { signal } = new AbortController();
    const result = { spec, columns: [], rows: [], timeZoneId: "UTC" };
    vi.mocked(apiClient.post).mockResolvedValue({ data: { data: result } });
    expect(await reportBuilderService.preview(spec, signal)).toBe(result);
    expect(apiClient.post).toHaveBeenLastCalledWith("/reports/preview", spec, { signal });
    expect(await reportBuilderService.preview(spec, signal, 19)).toBe(result);
    expect(apiClient.post).toHaveBeenLastCalledWith("/reports/saved/19/preview", undefined, { signal });
  });

  it("sends the saved version in If-Match and returns the server's replacement version", async () => {
    const { signal } = new AbortController();
    const request = { name: "My report", spec };
    vi.mocked(apiClient.put).mockResolvedValue({ data: { data: { id: 19, version: 52 } } });
    expect(await reportBuilderService.update(19, 37, request, signal)).toEqual({ id: 19, version: 52 });
    expect(apiClient.put).toHaveBeenLastCalledWith("/reports/saved/19", request, {
      headers: { "If-Match": '"37"' }, signal
    });
  });

  it.each(["csv", "xlsx", "pdf"] as const)("requests %s bytes from both server export endpoints", async format => {
    const { signal } = new AbortController();
    const refusal = new AxiosError("Export refused");
    vi.mocked(apiClient.post).mockRejectedValue(refusal);
    await expect(reportBuilderService.export(spec, format, signal)).rejects.toBe(refusal);
    expect(apiClient.post).toHaveBeenLastCalledWith(`/reports/export?format=${format}`, spec, { signal, responseType: "blob" });
    await expect(reportBuilderService.export(spec, format, signal, 19)).rejects.toBe(refusal);
    expect(apiClient.post).toHaveBeenLastCalledWith(`/reports/saved/19/export?format=${format}`, undefined, { signal, responseType: "blob" });
  });
});
