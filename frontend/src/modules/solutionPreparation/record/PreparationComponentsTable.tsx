import { useMemo } from "react";
import { Typography } from "@mui/material";
import { DetailTable, type DetailColumn } from "../../../components/lab";
import { Ltr } from "../../../components/Ltr";
import { useTranslation } from "../../../i18n";
import type { SolutionPreparationComponentResponse } from "../types";

interface Props {
  components: SolutionPreparationComponentResponse[];
}

export function PreparationComponentsTable({ components }: Props) {
  const { t } = useTranslation("solutionPreparation");

  const columns = useMemo<DetailColumn<SolutionPreparationComponentResponse>[]>(() => [
    {
      key: "order",
      label: t("componentsTable.columns.order"),
      width: 40,
      render: (c) => <Ltr>{c.order}</Ltr>
    },
    {
      key: "reagentMaterial",
      label: t("componentsTable.columns.reagentMaterial"),
      colSpan: (c) => (c.kind === "Text" ? 4 : 1),
      render: (c) =>
        c.kind === "Text" ? (
          <Typography variant="body2" sx={{ fontStyle: "italic" }}>{c.text}</Typography>
        ) : (
          <>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{c.entryName}</Typography>
            <Typography variant="caption" sx={{ color: "text.secondary" }}>
              {c.kind === "PreparedSolution" ? t("componentsTable.preparedSolution") : <Ltr>{c.entryCode}</Ltr>}
            </Typography>
          </>
        )
    },
    {
      key: "targetQuantity",
      label: t("componentsTable.columns.targetQuantity"),
      colSpan: (c) => (c.kind === "Text" ? 0 : 1),
      render: (c) => <Ltr>{c.recipeQuantity} {c.recipeUnit}</Ltr>
    },
    {
      key: "consumedLot",
      label: t("componentsTable.columns.consumedLot"),
      colSpan: (c) => (c.kind === "Text" ? 0 : 1),
      render: (c) =>
        c.kind === "PreparedSolution" ? (
          c.sourcePreparationCode ? (
            <Typography variant="body2" sx={{ fontFamily: "monospace", fontWeight: 700 }}>
              <Ltr>{c.sourcePreparationCode}</Ltr>
            </Typography>
          ) : (
            <Typography variant="caption" sx={{ color: "text.secondary", fontStyle: "italic" }}>
              {t("componentsTable.none")}
            </Typography>
          )
        ) : c.lotBatchNumber ? (
          <Typography variant="body2" sx={{ fontFamily: "monospace", fontWeight: 700 }}>
            <Ltr>{c.lotBatchNumber}</Ltr>
          </Typography>
        ) : (
          <Typography variant="caption" sx={{ color: "text.secondary", fontStyle: "italic" }}>
            {t("componentsTable.none")}
          </Typography>
        )
    },
    {
      key: "quantityUsed",
      label: t("componentsTable.columns.quantityUsed"),
      numeric: true,
      colSpan: (c) => (c.kind === "Text" ? 0 : 1),
      render: (c) =>
        c.quantityUsed != null ? (
          <Typography variant="body2" sx={{ fontWeight: 700 }}>
            <Ltr>{c.quantityUsed} {c.kind === "PreparedSolution" ? c.recipeUnit ?? "" : c.lotUnit ?? ""}</Ltr>
          </Typography>
        ) : (
          "—"
        )
    }
  ], [t]);

  return (
    <DetailTable
      label={t("record.componentsHeading")}
      columns={columns}
      rows={components}
      getRowId={(c) => c.id}
      hover={false}
    />
  );
}
