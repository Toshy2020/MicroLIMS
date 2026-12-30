import { useState } from "react";
import { Box, Link, Stack, Typography, useTheme } from "@mui/material";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutlined";
import { Link as RouterLink } from "react-router-dom";
import { RegisterTable } from "../../../../components/lab";
import type { RegisterColumn, RegisterRowAction } from "../../../../components/lab";
import { TableToolbar } from "../../../../components/lab/table/TableToolbar";
import type { UseTableState } from "../../../../components/lab/table/useTableState";
import { StatusBadge } from "../../../../components/StatusBadge";
import { useAuth } from "../../../../contexts/AuthContext";
import { useActionAvailability } from "../../../../hooks/useActionAvailability";
import { useTranslation } from "../../../../i18n";
import { PERMISSIONS } from "../../../../routes/routes";
import { monospaceFontFamily } from "../../../../theme/palette";
import { formatLabCalendarDate } from "../../../../utils/formatDate";
import type { MediaLot } from "../../mediaEvaluation/types/mediaEvaluationTypes";
import { isLotExpired, lifecycleOf } from "../mediaLifecycle";

interface Props {
  lots: MediaLot[];
  awaitingApprovalIds: Set<number>;
  awaitingKnown?: boolean;
  fromState?: string;
  loading?: boolean;
  isFiltered?: boolean;
  tableKey?: string;
  tableState?: UseTableState;
  showToolbar?: boolean;
  onOpenLot: (lot: MediaLot) => void;
  onViewPrintableRecord: (lotId: number) => void;
  onViewAuditHistory: (lotId: number) => void;
  onRequestReleaseDecision?: (lot: MediaLot, approved: boolean, anchor?: HTMLElement) => void;
}

export function MediaLotRegisterTable({
  lots,
  awaitingApprovalIds,
  awaitingKnown = true,
  fromState,
  loading,
  isFiltered,
  tableKey,
  tableState,
  showToolbar = false,
  onOpenLot,
  onViewPrintableRecord,
  onViewAuditHistory,
  onRequestReleaseDecision
}: Props) {
  const { t } = useTranslation("labConfig");
  const { permissions } = useAuth();
  const theme = useTheme();
  const canRelease = permissions.includes(PERMISSIONS.MEDIA_RELEASE);
  const canViewAudit = permissions.includes(PERMISSIONS.AUDIT_VIEW);
  const [menuLot, setMenuLot] = useState<{ id: number } | null>(null);
  const availability = useActionAvailability("media", menuLot?.id ?? null);

  const statusTextOf = (lot: MediaLot) => {
    const lifecycle = lifecycleOf(lot, awaitingApprovalIds);
    if (!awaitingKnown && (lifecycle === "Pending Evaluation" || lifecycle === "Awaiting Approval")) {
      return null;
    }
    return lifecycle;
  };

  const renderStatus = (lot: MediaLot) => {
    const lifecycle = statusTextOf(lot);
    if (lifecycle === null) {
      return (
        <Typography component="span" sx={{ fontSize: 12, color: "text.secondary" }}>
          {t("media.lotsRegister.countsUnknown")}
        </Typography>
      );
    }
    return <StatusBadge status={lifecycle} label={t(`media.lotsRegister.statuses.${lifecycle}`)} />;
  };

  const renderExpiry = (lot: MediaLot) => {
    const expired = isLotExpired(lot);
    const formatted = lot.expiryDate ? formatLabCalendarDate(lot.expiryDate) : "—";
    if (!expired) {
      return (
        <Typography
          component="span"
          sx={{ fontSize: 13, color: "text.primary", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}
        >
          {formatted}
        </Typography>
      );
    }
    return (
      <Stack spacing={0.25}>
        <Typography
          component="span"
          sx={{
            fontSize: 13,
            fontWeight: 700,
            color: theme.custom.status.detected.text,
            fontVariantNumeric: "tabular-nums",
            whiteSpace: "nowrap"
          }}
        >
          {formatted}
        </Typography>
        <Box
          component="span"
          sx={{
            display: "inline-flex",
            alignItems: "center",
            gap: 0.5,
            fontSize: 12,
            fontWeight: 600,
            color: theme.custom.status.detected.text
          }}
        >
          <ErrorOutlineIcon sx={{ fontSize: 14 }} aria-hidden="true" />
          {t("media.lotsRegister.expiredFlag")}
        </Box>
      </Stack>
    );
  };

  const lotLink = (lot: MediaLot) => (
    <Link
      component={RouterLink}
      to={`/laboratory-configuration/media/${lot.id}`}
      state={fromState ? { from: fromState } : undefined}
      onClick={(e) => e.stopPropagation()}
      sx={{
        fontWeight: 700,
        fontSize: 13,
        fontFamily: monospaceFontFamily,
        color: "primary.main",
        textDecoration: "underline",
        "&:hover": { textDecorationThickness: 2 }
      }}
    >
      {lot.lotNumber}
    </Link>
  );

  // Order matches media-laptop.png; keys keep saved views compatible with tableRegistry.json.
  const columns: RegisterColumn<MediaLot>[] = [
    {
      key: "status",
      label: t("media.lotsRegister.columns.status"),
      sortable: true,
      sortValue: (lot) => statusTextOf(lot) ?? "",
      render: renderStatus
    },
    {
      key: "lotNumber",
      label: t("media.lotsRegister.columns.lotNumber"),
      sortable: true,
      render: lotLink
    },
    {
      key: "material",
      label: t("media.lotsRegister.columns.dehydratedMaterial"),
      sortable: true,
      sortValue: (lot) => lot.material?.materialName ?? "",
      render: (lot) =>
        lot.material ? (
          <Box>
            <Typography sx={{ fontSize: 13, fontWeight: 700, color: "text.primary" }}>
              {lot.material.materialName}
            </Typography>
            {lot.material.batchNumber && (
              <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                {t("media.lotsRegister.batchLine", { batchNumber: lot.material.batchNumber })}
              </Typography>
            )}
          </Box>
        ) : (
          "—"
        )
    },
    {
      key: "preparedAt",
      label: t("media.lotsRegister.columns.prepared"),
      sortable: true,
      render: (lot) => (
        <Typography
          component="span"
          sx={{ fontSize: 13, color: "text.primary", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}
        >
          {lot.preparedAt ? formatLabCalendarDate(lot.preparedAt) : "—"}
        </Typography>
      )
    },
    {
      key: "expiryDate",
      label: t("media.lotsRegister.columns.expiry"),
      sortable: true,
      render: renderExpiry
    }
  ];

  const rowActions = (lot: MediaLot): RegisterRowAction[] => {
    const actions: RegisterRowAction[] = [];
    const lifecycle = statusTextOf(lot);

    if (lifecycle === "Awaiting Approval" && onRequestReleaseDecision) {
      // Release and reject use the same media.release answer: off while it is read, then the server's words;
      // when the check itself fails they work as before and the server decides.
      const own = menuLot?.id === lot.id;
      const answer = own ? availability.get("media.release") : null;
      const reason = answer && !answer.allowed ? answer.reason : undefined;
      const disabled = own && availability.loading;

      actions.push({
        label: t("media.lotsRegister.actions.releaseLot"),
        reason,
        disabled,
        onClick: (anchor) => onRequestReleaseDecision(lot, true, anchor)
      });
      if (canRelease || !(own && availability.failed)) {
        actions.push({
          label: t("media.lotsRegister.actions.rejectLot"),
          danger: true,
          reason,
          disabled,
          onClick: (anchor) => onRequestReleaseDecision(lot, false, anchor)
        });
      }
    }

    actions.push({
      label: t("media.lotsRegister.actions.openRecord"),
      onClick: () => onOpenLot(lot)
    });
    actions.push({
      label: t("media.lotsRegister.actions.viewPrintable"),
      onClick: () => onViewPrintableRecord(lot.id)
    });
    if (canViewAudit) {
      actions.push({
        label: t("media.lotsRegister.actions.history"),
        onClick: () => onViewAuditHistory(lot.id)
      });
    }
    return actions;
  };

  return (
    <RegisterTable
      onRowActionsOpen={(lot: MediaLot | null) => setMenuLot(lot ? { id: lot.id } : null)}
      columns={columns}
      rows={lots}
      getRowId={(lot) => lot.id}
      tableKey={tableKey}
      tableState={tableState}
      toolbar={
        showToolbar && tableKey && tableState ? (
          <TableToolbar tableKey={tableKey} tableState={tableState} showSearch={false} />
        ) : undefined
      }
      loading={loading}
      onRowClick={onOpenLot}
      rowActions={rowActions}
      renderPhoneCard={(lot, menuButton) => (
        <Stack spacing={1}>
          <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 1 }}>
            {renderStatus(lot)}
            {menuButton}
          </Box>
          {lotLink(lot)}
          <Box>
            <Typography sx={{ fontSize: 13.5, fontWeight: 700, color: "text.primary" }}>
              {lot.material?.materialName ?? "—"}
            </Typography>
            {lot.material?.batchNumber && (
              <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                {t("media.lotsRegister.batchLine", { batchNumber: lot.material.batchNumber })}
              </Typography>
            )}
          </Box>
          <Box sx={{ display: "grid", gridTemplateColumns: "auto 1fr", columnGap: 2, rowGap: 0.5, fontSize: 13 }}>
            <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>
              {t("media.lotsRegister.columns.prepared")}
            </Typography>
            <Typography sx={{ fontSize: 13, fontVariantNumeric: "tabular-nums" }}>
              {lot.preparedAt ? formatLabCalendarDate(lot.preparedAt) : "—"}
            </Typography>
            <Typography sx={{ fontSize: 12.5, color: "text.secondary" }}>
              {t("media.lotsRegister.columns.expiry")}
            </Typography>
            <Box>{renderExpiry(lot)}</Box>
          </Box>
        </Stack>
      )}
      empty={
        isFiltered
          ? { title: t("media.lotsRegister.emptyFilteredTitle"), description: t("media.lotsRegister.emptyFilteredDesc") }
          : { title: t("media.lotsRegister.emptyTitle"), description: t("media.lotsRegister.emptyDesc") }
      }
    />
  );
}
