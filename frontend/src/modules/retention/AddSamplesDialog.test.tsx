import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen } from "@testing-library/react";
import { retentionService } from "../../services/retentionService";
import { AddSamplesDialog } from "./AddSamplesDialog";
import { disposalRequestDetail, renderRetention, retainedSummary } from "./testFixtures";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  localStorage.clear();
});

describe("AddSamplesDialog", () => {
  it("formats retentionEndDate as a calendar date under America/Los_Angeles", async () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    vi.spyOn(retentionService, "dueForDisposal").mockResolvedValue([
      { ...retainedSummary, id: 25, number: "RS-2026-00025", retentionEndDate: "2027-06-30" }
    ]);

    renderRetention(
      <AddSamplesDialog detail={disposalRequestDetail} close={vi.fn()} added={vi.fn()} />,
      ["Retention.Manage"]
    );

    expect(await screen.findByText(/RS-2026-00025.*30 Jun 2027/)).toBeTruthy();
    expect(screen.queryByText(/2027-06-30/)).toBeNull();
  });
});
