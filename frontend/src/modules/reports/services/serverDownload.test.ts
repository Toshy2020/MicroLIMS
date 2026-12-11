import { afterEach, expect, it, vi } from "vitest";
import { apiClient } from "../../../services/apiClient";
import { postReportDownload } from "./serverDownload";

vi.mock("../../../services/apiClient", () => ({ apiClient: { post: vi.fn() } }));
afterEach(() => vi.restoreAllMocks());

it("downloads the server file with the request signal and attachment name", async () => {
  const data = new Blob(["%PDF"]);
  vi.mocked(apiClient.post).mockResolvedValue({ data, headers: { "content-disposition": "attachment; filename*=UTF-8''server%20report.pdf" } });
  const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:server-report");
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    expect(this.download).toBe("server report.pdf");
    expect(this.href).toBe("blob:server-report");
  });
  const controller = new AbortController();
  await postReportDownload("/reporting/results/export/pdf", { mode: "page" }, "fallback.pdf", controller.signal);
  expect(apiClient.post).toHaveBeenCalledWith("/reporting/results/export/pdf", { mode: "page" },
    { responseType: "blob", signal: controller.signal });
  expect(create).toHaveBeenCalledWith(data);
  expect(click).toHaveBeenCalledOnce();
});
