import { useMemo } from "react";
import { KpiStrip, type SummaryTile } from "../../../components/lab";
import type { StatusTone } from "../../../theme/statusTokens";
import { useTranslation } from "../../../i18n";

// These tiles used to count sample categories (Product/RM/PM/Water/AC/EM),
// which duplicated the Item Type dropdown immediately below them. They now
// answer the question the workspace is actually opened to answer - what is
// outstanding, and what of it is mine.

export type WorkloadFilterKey =
  | "needsPreparation"
  | "readyToRead"
  | "awaitingReview"
  | "overdue"
  | "mine"
  | "unassigned";

export type DeepLinkWorkloadFilterKey =
  | "retestInProgress"
  | "reviewOverdue"
  | "approvalOverdue";

export type AllWorkloadFilterKey = WorkloadFilterKey | DeepLinkWorkloadFilterKey;

// The rules these tiles represent live on the server, in
// TestingWorkspaceService: one definition drives both GET /api/testorders/counts
// (the numbers on these tiles) and GET /api/testorders/page (the list beneath
// them), so a tile still cannot claim a number the register does not show.
//
// They used to be duplicated here as WORKLOAD_PREDICATES, evaluated over every
// sample the browser had downloaded. That copy is gone rather than left
// unreferenced: two definitions of one GMP rule drift, and the frontend is not
// where laboratory logic belongs. What stays below is presentation only -
// label, hint and tone.

interface TileConfig {
  key: WorkloadFilterKey;
  tone: StatusTone;
  assignersOnly?: boolean;
}

const TILES: TileConfig[] = [
  { key: "needsPreparation", tone: "inconclusive" },
  { key: "readyToRead", tone: "purple" },
  { key: "awaitingReview", tone: "info" },
  { key: "overdue", tone: "detected" },
  { key: "mine", tone: "action" },
  { key: "unassigned", tone: "pending", assignersOnly: true }
];

interface Props {
  counts?: Record<WorkloadFilterKey, number> | null;
  activeKey: AllWorkloadFilterKey | null;
  onSelect: (key: WorkloadFilterKey) => void;
  // "All samples" tab - clears the workload filter.
  onClear?: () => void;
  // Total for the All samples tab, when known (no queue filter active).
  allCount?: number | null;
  canAssignAnalyst: boolean;
}

// Work queues as a row of tabs above the register: one tap filters the list
// to that queue. Queues with work take their tone's colour; empty ones stay
// grey so the eye lands on what needs doing.
export function SampleStatusKpiCards({ counts, activeKey, onSelect, onClear, allCount, canAssignAnalyst }: Props) {
  const { t } = useTranslation("receiving");
  const tiles = useMemo(() => TILES.filter((tile) => !tile.assignersOnly || canAssignAnalyst), [canAssignAnalyst]);
  const stripTiles = useMemo<SummaryTile[]>(() => {
    const isTileKey = (k: AllWorkloadFilterKey | null) => tiles.some((tile) => tile.key === k);
    const items: SummaryTile[] = [];
    if (onClear) {
      items.push({
        id: "all",
        label: t("kpi.all.label"),
        hint: t("kpi.all.hint"),
        value: allCount ?? null,
        active: !activeKey || !isTileKey(activeKey),
        onClick: onClear
      });
    }
    for (const tile of tiles) {
      items.push({
        id: tile.key,
        label: t(`kpi.${tile.key}.label`),
        hint: t(`kpi.${tile.key}.hint`),
        value: counts ? (counts[tile.key] ?? 0) : null, // null while loading: blank, not a false zero
        tone: tile.tone,
        active: activeKey === tile.key,
        onClick: () => onSelect(tile.key)
      });
    }
    return items;
  }, [activeKey, allCount, counts, onClear, onSelect, t, tiles]);

  return <KpiStrip variant="tabs" ariaLabel={t("kpi.navAria")} tiles={stripTiles} />;
}
