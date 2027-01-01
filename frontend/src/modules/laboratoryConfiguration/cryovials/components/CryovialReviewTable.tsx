import type { ReactNode } from "react";
import type { TFunction } from "i18next";
import { Box, Typography } from "@mui/material";
import { useTranslation } from "../../../../i18n";
import { RegisterTable } from "../../../../components/lab";
import type { RegisterColumn, RegisterRowAction } from "../../../../components/lab";
import type { UseTableState } from "../../../../components/lab/table/useTableState";
import { StatusBadge, ToneBadge } from "../../../../components/StatusBadge";
import { Ltr } from "../../../../components/Ltr";
import { formatLabDate, formatLabCalendarDate } from "../../../../utils/formatDate";
import { monospaceFontFamily } from "../../../../theme/palette";
import type { CryovialItem } from "../types/cryovialTypes";
import { cryovialStatus, isExpiringSoon, organismName, stillAllows, CRYOVIAL_STATUSES, type CryovialAction } from "../cryovialStatus";

interface CryovialReviewTableProps {
  items: CryovialItem[];
  loading?: boolean;
  isFiltered?: boolean;
  tableKey: string;
  tableState: UseTableState;
  toolbar?: ReactNode;
  serverNow: Date | null;
  userId: number | null;
  // Approving, rejecting and moving need the approval permission; the server repeats the check.
  canApprove: boolean;
  onAction: (action: CryovialAction, cryovial: CryovialItem) => void;
}

const BADGE: Record<Exclude<ReturnType<typeof cryovialStatus>, "Depleted">, string> = {
  PendingReview: "PendingReview",
  Approved: "Approved",
  Rejected: "Rejected",
  Destroyed: "Destroyed"
};

const secondary = { fontSize: 12, color: "text.secondary" } as const;

function getColumns(t: TFunction<"labConfig">, serverNow: Date | null): RegisterColumn<CryovialItem>[] {
  return [
    {
      key: "approvalStatus", label: t("cryovials.table.columns.status"), sortable: true,
      sortValue: (c) => CRYOVIAL_STATUSES.indexOf(cryovialStatus(c)),
      render: (c) => {
        const status = cryovialStatus(c);
        const label = t(`cryovials.statuses.${status}`);
        // Depleted is red here and in "Approved stock": nothing is left to use.
        if (status === "Depleted") return <ToneBadge tone="detected" shape="attention" label={label} />;
        return <StatusBadge status={BADGE[status]} label={label} />;
      }
    },
    {
      key: "code", label: t("cryovials.table.columns.code"), sortable: true,
      render: (c) => (
        <>
          <Typography sx={{ fontSize: 13, fontWeight: 700, fontFamily: monospaceFontFamily }}><Ltr>{c.code}</Ltr></Typography>
          {c.storageCondition && <Typography sx={secondary}>{c.storageCondition}</Typography>}
        </>
      )
    },
    {
      key: "organism", label: t("cryovials.table.columns.organismAndSource"), sortable: true, sortValue: organismName,
      render: (c) => {
        const atccNumber = c.organism?.atccNumber;
        const atcc = atccNumber ? t("cryovials.table.atcc", { number: atccNumber.replace(/^ATCC[\s-]*/i, "") }) : "";
        return (
          <>
            <Typography sx={{ fontSize: 13, fontWeight: 700, fontStyle: "italic" }}>
              {organismName(c)}
              {atcc && <Typography component="span" sx={{ ...secondary, fontStyle: "normal", marginInlineStart: 0.5 }}>{atcc}</Typography>}
            </Typography>
            {c.referenceOrganismCode && (
              <Typography sx={secondary}>
                {t("cryovials.table.strain", {
                  code: c.referenceOrganismCode,
                  collection: c.cultureCollection,
                  number: c.strainNumber ? ` ${c.strainNumber}` : ""
                })}
              </Typography>
            )}
            {c.material && (
              <Typography sx={secondary}>
                {t("cryovials.table.materialBatch", { name: c.material.materialName, batch: c.material.batchNumber })}
              </Typography>
            )}
          </>
        );
      }
    },
    {
      key: "vialsRemaining", label: t("cryovials.table.columns.vialsLeft"), sortable: true,
      render: (c) => {
        const none = c.vialsRemaining <= 0;
        return (
          <Box sx={{ color: none ? "error.main" : "text.primary", fontVariantNumeric: "tabular-nums" }}>
            <Typography sx={{ fontSize: 13, fontWeight: 700 }}>
              {t("cryovials.table.vialsLeft", { remaining: c.vialsRemaining, prepared: c.numberOfVialsPrepared })}
            </Typography>
            {none && <Typography sx={{ fontSize: 12, fontWeight: 600 }}>{t("cryovials.table.depleted")}</Typography>}
          </Box>
        );
      }
    },
    {
      key: "preparedAt", label: t("cryovials.table.columns.prepared"), sortable: true,
      render: (c) => (
        <>
          <Typography sx={{ fontSize: 13 }}>{formatLabDate(c.preparedAt)}</Typography>
          {c.preparedByName && <Typography sx={secondary}>{c.preparedByName}</Typography>}
        </>
      )
    },
    {
      key: "expiryDate", label: t("cryovials.table.columns.expiry"), sortable: true,
      render: (c) => {
        const soon = isExpiringSoon(c, serverNow);
        return (
          <>
            <Typography sx={{ fontSize: 13, fontWeight: c.isExpired ? 700 : 400, color: c.isExpired ? "error.main" : "text.primary", whiteSpace: "nowrap" }}>
              {formatLabCalendarDate(c.expiryDate)}
            </Typography>
            {c.isExpired && <Typography sx={{ fontSize: 12, fontWeight: 700, color: "error.main" }}>{t("cryovials.table.expired")}</Typography>}
            {soon && <Box sx={{ mt: 0.25 }}><StatusBadge status="ExpiringSoon" label={t("cryovials.table.expiringSoon")} /></Box>}
          </>
        );
      }
    }
  ];
}

export function CryovialReviewTable({
  items, loading, isFiltered, tableKey, tableState, toolbar, serverNow, userId, canApprove, onAction
}: CryovialReviewTableProps) {
  const { t } = useTranslation("labConfig");
  const columns = getColumns(t, serverNow);

  const rowActions = (c: CryovialItem): RegisterRowAction[] => {
    const actions: RegisterRowAction[] = [];
    const add = (action: CryovialAction, label: string, extra: Partial<RegisterRowAction> = {}) =>
      actions.push({ label, onClick: () => onAction(action, c), ...extra });
    if (stillAllows("approve", c)) {
      const reason = !canApprove
        ? t("cryovials.table.needsApprovalPermission")
        : userId !== null && c.preparedByUserId === userId
          ? t("cryovials.table.ownBatch")
          : undefined;
      const refused = reason ? { disabled: true, reason } : {};
      add("approve", t("cryovials.table.actions.approve"), refused);
      add("reject", t("cryovials.table.actions.reject"), { danger: true, ...refused });
    } else {
      if (stillAllows("thaw", c)) add("thaw", t("cryovials.table.actions.thaw"));
      if (canApprove && stillAllows("move", c)) add("move", t("cryovials.table.actions.moveStorage"));
      if (stillAllows("destroy", c)) add("destroy", t("cryovials.table.actions.destroy"), { danger: true });
    }
    actions.push({ label: t("cryovials.table.actions.viewReport"), onClick: () => window.open(`/cryovials/${c.id}/report`, "_blank", "noopener") });
    return actions;
  };

  return (
    <RegisterTable
      columns={columns}
      rows={items}
      getRowId={(c) => c.id}
      rowActionsLabel={(c) => c.code}
      tableKey={tableKey}
      tableState={tableState}
      toolbar={toolbar}
      loading={loading}
      rowActions={rowActions}
      empty={
        isFiltered
          ? { title: t("cryovials.table.emptyFilteredTitle"), description: t("cryovials.table.emptyFilteredDesc") }
          : { title: t("cryovials.table.emptyTitle"), description: t("cryovials.table.emptyDesc") }
      }
    />
  );
}
