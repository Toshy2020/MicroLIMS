import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../../../services/apiClient";
import { MaterialService } from "./MaterialService";

// The HTTP boundary: what the release request carries.
vi.mock("../../../../services/apiClient", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../../../services/apiClient")>();
  return { ...real, apiClient: { post: vi.fn() } };
});

afterEach(() => vi.clearAllMocks());

describe("MaterialService.release", () => {
  it("sends the version of the lot the signer was shown as If-Match", async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { data: {} } });
    const body = { password: "test-password", approved: true, comment: null };

    await MaterialService.release(45, body, 7);

    expect(apiClient.post).toHaveBeenCalledWith("/materials/45/release", body, { headers: { "If-Match": '"7"' } });
  });
});
