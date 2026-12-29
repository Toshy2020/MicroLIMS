import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { AuditHistoryDialog } from "../../components/AuditHistoryDialog";
import { AuditEventDrawer } from "./components/AuditEventDrawer";
import { AuditSearchService } from "./services/AuditSearchService";
import type { AuditLogItem } from "./types/auditTypes";

vi.mock("./services/AuditSearchService", () => ({
  AuditSearchService: {
    getForEntity: vi.fn(),
    getTraceability: vi.fn(),
    getTraceabilityForEntity: vi.fn()
  }
}));

const baseEvent: AuditLogItem = {
  id: 1,
  entityName: "Sample",
  entityId: "55",
  action: "Create",
  previousValue: null,
  newValue: '{"Code":"SMP-1","Note":null}',
  userId: 7,
  userName: "Rana Reviewer",
  userCurrentRole: "Reviewer",
  userUsername: "rana",
  timestamp: "2026-11-17T20:30:00Z",
  batchNumber: null,
  controlNumber: null,
  sampleReferenceNumber: "FP1126055",
  mediaLotNumber: "ML-09",
  referenceStrainCode: null,
  cryovialCode: "CRV-01",
  sampleId: 55,
  testOrderId: null,
  actionCategory: "Workflow",
  actorType: "User",
  correlationId: "corr-1",
  reason: "Registered for release",
  entityIdNegative: false,
  correctedByAuditLogId: null
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(AuditSearchService.getForEntity).mockResolvedValue([]);
  vi.mocked(AuditSearchService.getTraceability).mockResolvedValue({
    primaryCategory: "Sample",
    rootIdentifier: "FP1126055",
    nodes: [
      {
        nodeType: "Sample",
        identifier: "FP1126055",
        title: "Sample record",
        status: "Approved",
        description: null,
        entityId: 55,
        navigationTarget: null,
        timestamp: null
      }
    ]
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("AuditEventDrawer behaviour", () => {
  it("shows the reason and resets expanded raw values and empty fields when switching events", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <PinnedLightTheme>
        <MemoryRouter>
          <AuditEventDrawer open event={baseEvent} onClose={vi.fn()} onViewRecordHistory={vi.fn()} labelled />
        </MemoryRouter>
      </PinnedLightTheme>
    );

    expect(screen.getByText("Registered for release")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Show 1 empty field" }));
    await user.click(screen.getByRole("button", { name: "Show raw values" }));
    expect(screen.getByRole("button", { name: "Hide 1 empty field" }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: "Hide raw values" }).getAttribute("aria-expanded")).toBe("true");

    const nextEvent: AuditLogItem = { ...baseEvent, id: 2, reason: "Second event reason", newValue: '{"Code":"SMP-2","Note":null}' };
    rerender(
      <PinnedLightTheme>
        <MemoryRouter>
          <AuditEventDrawer open event={nextEvent} onClose={vi.fn()} onViewRecordHistory={vi.fn()} labelled />
        </MemoryRouter>
      </PinnedLightTheme>
    );

    expect(screen.getByText("Second event reason")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show 1 empty field" }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByRole("button", { name: "Show raw values" }).getAttribute("aria-expanded")).toBe("false");
  });

  it.each([
    ["Sample", "FP1126055"],
    ["Media", "ML-09"],
    ["Cryovial", "CRV-01"],
    ["Result", undefined],
    ["TestOrder", undefined]
  ])("passes record name for %s only when the reference belongs to that same record", async (entityName, expectedName) => {
    const user = userEvent.setup();
    const onViewRecordHistory = vi.fn();
    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <AuditEventDrawer
            open
            event={{ ...baseEvent, entityName }}
            onClose={vi.fn()}
            onViewRecordHistory={onViewRecordHistory}
            labelled
          />
        </MemoryRouter>
      </PinnedLightTheme>
    );

    await user.click(screen.getByRole("button", { name: /View Complete History/ }));
    expect(onViewRecordHistory).toHaveBeenCalledWith(entityName, "55", expectedName);
  });

  it("passes node.identifier from the traceability chain when opening history", async () => {
    const user = userEvent.setup();
    const onViewRecordHistory = vi.fn();
    render(
      <PinnedLightTheme>
        <MemoryRouter>
          <AuditEventDrawer open event={baseEvent} onClose={vi.fn()} onViewRecordHistory={onViewRecordHistory} labelled />
        </MemoryRouter>
      </PinnedLightTheme>
    );

    await user.click(await screen.findByRole("button", { name: "View Audit History" }));
    expect(onViewRecordHistory).toHaveBeenCalledWith("Sample", 55, "FP1126055");
  });
});

describe("AuditHistoryDialog title", () => {
  it("shows record name and number when known", async () => {
    render(
      <PinnedLightTheme>
        <AuditHistoryDialog open entityName="EquipmentInventory" entityId={3} recordName="BAL-07" onClose={vi.fn()} />
      </PinnedLightTheme>
    );
    expect(await screen.findByRole("dialog", { name: "Audit history · Equipment Record BAL-07 (record 3)" })).toBeTruthy();
  });

  it.each([undefined, null, "", "   "])("shows record number only when name is %j", async (recordName) => {
    render(
      <PinnedLightTheme>
        <AuditHistoryDialog open entityName="EquipmentInventory" entityId={3} recordName={recordName} onClose={vi.fn()} />
      </PinnedLightTheme>
    );
    expect(await screen.findByRole("dialog", { name: "Audit history · Equipment Record (record 3)" })).toBeTruthy();
  });
});
