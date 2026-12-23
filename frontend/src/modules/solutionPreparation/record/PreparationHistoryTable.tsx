import { useMemo } from "react";
import { Box } from "@mui/material";
import { DetailTable, type DetailColumn } from "../../../components/lab";
import { Ltr } from "../../../components/Ltr";
import { useTranslation } from "../../../i18n";
import { PreparationStatusBadge } from "../components/PreparationStatusBadge";
import { formatDateTimeWithTimeZone } from "../../../utils/formatDate";
import type { SolutionPreparationStatusHistoryResponse } from "../types";

interface Props {
  history: SolutionPreparationStatusHistoryResponse[];
}

export function PreparationHistoryTable({ history }: Props) {
  const { t } = useTranslation("solutionPreparation");

  const columns = useMemo<DetailColumn<SolutionPreparationStatusHistoryResponse>[]>(() => [
    {
      key: "transition",
      label: t("historyTable.columns.transition"),
      render: (h) => (
        <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          {h.fromStatus && <PreparationStatusBadge status={h.fromStatus} />}
          {h.fromStatus && <span>→</span>}
          <PreparationStatusBadge status={h.toStatus} />
        </Box>
      )
    },
    {
      key: "changedBy",
      label: t("historyTable.columns.changedBy"),
      render: (h) => h.changedByUserName || t("historyTable.automaticSystem")
    },
    {
      key: "changedAt",
      label: t("historyTable.columns.changedAt"),
      render: (h) => <Ltr>{formatDateTimeWithTimeZone(h.changedAt)}</Ltr>
    },
    {
      key: "reason",
      label: t("historyTable.columns.reason"),
      render: (h) => h.reason || "—"
    }
  ], [t]);

  return (
    <DetailTable
      label={t("record.statusHistoryHeading")}
      columns={columns}
      rows={history}
      getRowId={(_, i) => i}
      hover={false}
    />
  );
}
