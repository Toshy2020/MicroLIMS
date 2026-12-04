import { afterEach, expect, it, vi } from "vitest";
import { apiClient } from "./apiClient";
import { stabilityService } from "./stabilityService";

afterEach(() => vi.restoreAllMocks());

it("downloads results through the logged CSV endpoint", async () => {
  const data = new Blob(["Batch,Test"], { type: "text/csv" });
  const get = vi.spyOn(apiClient, "get").mockResolvedValue({ data });
  expect(await stabilityService.csv(42)).toBe(data);
  expect(get).toHaveBeenCalledWith("/stability/protocols/42/results/csv", { responseType: "blob" });
});

it("uses the protocol version to create a report draft", async () => {
  const post = vi.spyOn(apiClient, "post").mockResolvedValue({ data: { data: {} } });
  await stabilityService.createReport(42, 19);
  expect(post).toHaveBeenCalledWith("/stability/protocols/42/report", undefined,
    expect.objectContaining({ headers: expect.objectContaining({ "If-Match": '"19"' }) }));
});
