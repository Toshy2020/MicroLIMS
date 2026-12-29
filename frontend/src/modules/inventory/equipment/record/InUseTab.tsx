import { useCallback, useEffect, useState } from "react";
import { Alert, Box, Stack, TextField, Typography } from "@mui/material";
import { DateField } from "../../../../components/DateField";
import { LoadErrorAlert } from "../../../../components/LoadErrorAlert";
import { TableSkeleton } from "../../../../components/TableSkeleton";
import { DetailTable, type DetailColumn } from "../../../../components/lab/DetailTable";
import { useTranslation } from "../../../../i18n";
import { useStabilityRead } from "../../../stability/useStabilityRead";
import { EquipmentInventoryService } from "../services/EquipmentInventoryService";
import type { EquipmentActivity } from "../types/equipmentTypes";
import { ActivityDescription, ActivityItem, MediaCell, WorkTime } from "../components/equipmentCells";
import { RemovalNotRecorded } from "../components/FindItemPanel";

interface Props {
  equipmentId: number;
  // What is inside now, read by the page (it also names the tab and the problem box).
  now: EquipmentActivity[] | undefined;
  nowFailed: boolean;
  onRetryNow: () => void;
}

const rowId = (a: EquipmentActivity) => `${a.kind}-${a.activityId}`;

export function InUseTab({ equipmentId, now, nowFailed, onRetryNow }: Props) {
  const { t } = useTranslation("inventory");
  const [itemCode, setItemCode] = useState("");
  const [asked, setAsked] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  // The code is asked for once the typing pauses.
  useEffect(() => {
    const timer = window.setTimeout(() => setAsked(itemCode.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [itemCode]);

  const load = useCallback(
    (signal: AbortSignal) =>
      EquipmentInventoryService.getHistory(
        equipmentId,
        { itemCode: asked || undefined, fromDate: fromDate || undefined, toDate: toDate || undefined },
        signal
      ),
    [equipmentId, asked, fromDate, toDate]
  );
  const history = useStabilityRead(load);
  const filtered = Boolean(asked || fromDate || toDate);

  const item: DetailColumn<EquipmentActivity> = { key: "item", label: t("equipment.use.item"), rowHeader: true, render: (a) => <ActivityItem activity={a} /> };
  const activity: DetailColumn<EquipmentActivity> = { key: "activity", label: t("equipment.use.activity"), render: (a) => <ActivityDescription activity={a} /> };
  const started: DetailColumn<EquipmentActivity> = { key: "started", label: t("equipment.use.started"), render: (a) => <WorkTime at={a.startedOn} by={a.startedBy} /> };
  const nowColumns: DetailColumn<EquipmentActivity>[] = [
    item,
    activity,
    { key: "media", label: t("equipment.use.media"), render: (a) => <MediaCell activity={a} /> },
    started,
    {
      key: "plannedEnd", label: t("equipment.use.plannedEnd"),
      render: (a) => (
        <>
          <WorkTime at={a.plannedEnd} missing="—" />
          {a.removalNotRecorded && <RemovalNotRecorded />}
        </>
      )
    }
  ];
  const earlierColumns: DetailColumn<EquipmentActivity>[] = [
    item,
    activity,
    started,
    { key: "ended", label: t("equipment.use.ended"), render: (a) => <WorkTime at={a.endedOn} by={a.endedOn ? a.endedBy : undefined} missing={t("equipment.endNotRecorded")} /> }
  ];

  return (
    <Stack spacing={2}>
      <Typography component="h2" variant="subtitle1" id="equip-use-now" sx={{ fontWeight: 700 }}>
        {t("equipment.use.now")}
      </Typography>
      {nowFailed ? (
        <LoadErrorAlert message={t("equipment.use.nowFailed")} onRetry={onRetryNow} />
      ) : !now ? (
        <TableSkeleton rows={2} cols={5} />
      ) : now.length === 0 ? (
        <Typography variant="body2" color="text.secondary">{t("equipment.use.nothing")}</Typography>
      ) : (
        <DetailTable labelledBy="equip-use-now" columns={nowColumns} rows={now} getRowId={rowId} dense={false} />
      )}

      <Typography component="h2" variant="subtitle1" id="equip-use-earlier" sx={{ fontWeight: 700 }}>
        {t("equipment.use.earlier")}
      </Typography>
      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1.5 }}>
        <TextField
          id="equip-use-item-filter"
          size="small"
          label={t("equipment.use.itemFilter")}
          value={itemCode}
          onChange={(e) => setItemCode(e.target.value)}
          sx={{ flex: "1 1 200px", maxWidth: 280 }}
        />
        <Box sx={{ width: { xs: "100%", sm: 180 } }}>
          <DateField label={t("equipment.use.from")} fullWidth value={fromDate} onChange={setFromDate} />
        </Box>
        <Box sx={{ width: { xs: "100%", sm: 180 } }}>
          <DateField label={t("equipment.use.to")} fullWidth value={toDate} onChange={setToDate} />
        </Box>
      </Box>
      {history.error !== undefined ? (
        <LoadErrorAlert message={t("equipment.use.earlierFailed")} onRetry={history.retry} />
      ) : !history.data ? (
        <TableSkeleton rows={3} cols={4} />
      ) : (
        <>
          {history.data.truncated && <Alert severity="info">{t("equipment.use.truncated")}</Alert>}
          {history.data.items.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              {t(filtered ? "equipment.use.noneMatching" : "equipment.use.noEarlier")}
            </Typography>
          ) : (
            <DetailTable labelledBy="equip-use-earlier" columns={earlierColumns} rows={history.data.items} getRowId={rowId} dense={false} />
          )}
        </>
      )}
    </Stack>
  );
}
