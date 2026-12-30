import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { i18n } from "../../../../i18n";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import { MarkOutOfStockDialog } from "./MarkOutOfStockDialog";

import type { MediaLot } from "../../mediaEvaluation/types/mediaEvaluationTypes";

afterEach(cleanup);

const lot: MediaLot = {
  id: 1,
  version: 1,
  materialId: 10,
  material: {
    id: 10,
    sectionId: 1,
    materialType: "DehydratedMedia",
    customType: null,
    materialName: "Tryptic Soy Agar",
    manufacturerName: "Oxoid",
    batchNumber: "OX-1",
    receivingDate: "2026-01-01",
    expiryDate: "2028-01-01",
    code: "TSA",
    location: "",
    mediaProductId: 1,
    organismId: null,
    atccNumber: null,
    quantityReceived: 500,
    quantityRemaining: 400,
    unit: "Gram",
    minimumStockLevel: 50,
    status: "InStock"
  },
  lotNumber: "TSA-001",
  manufacturerLot: "OX-1",
  manufacturerName: "Oxoid",
  totalWeight: 40,
  totalVolume: "1000 mL",
  autoclaveEquipmentId: 1,
  autoclaveProgram: "P01",
  loadType: "Media",
  temperature: 121,
  cycleTime: 15,
  cycleNumber: 1,
  ph: 7.3,
  expiryDate: "2027-06-30",
  preparedAt: "2026-12-01T08:00:00Z",
  preparedByUserId: 1,
  status: "Active",
  approvalStatus: "Approved",
  approvedByUserId: 2,
  approvedAt: "2026-12-02T08:00:00Z",
  isReleasedForUse: true
};

describe("MarkOutOfStockDialog language", () => {
  it("shows the English title by default", () => {
    render(
      <PinnedLightTheme>
        <MarkOutOfStockDialog open lot={lot} onClose={vi.fn()} onSuccess={vi.fn()} />
      </PinnedLightTheme>
    );
    expect(screen.getByText("Mark Media Lot Out of Stock")).toBeTruthy();
  });

  it("shows the Arabic title and buttons when Arabic is active", async () => {
    await i18n.changeLanguage("ar");
    await i18n.loadNamespaces(["labConfig"]);
    try {
      render(
        <PinnedLightTheme>
          <MarkOutOfStockDialog open lot={lot} onClose={vi.fn()} onSuccess={vi.fn()} />
        </PinnedLightTheme>
      );
      expect(screen.getByText("تحديد تشغيلة أوساط زرعية كمنتهية من المخزون")).toBeTruthy();
      expect(screen.getByRole("button", { name: "تأكيد نفاد المخزون" })).toBeTruthy();
    } finally {
      await i18n.changeLanguage("en");
    }
  });
});
