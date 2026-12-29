import { Box, Link, useTheme } from "@mui/material";
import { Link as RouterLink } from "react-router-dom";
import { Ltr } from "../../../../components/Ltr";
import { StatusBadge } from "../../../../components/StatusBadge";
import { useTranslation } from "../../../../i18n";
import { monospaceFontFamily } from "../../../../theme/palette";
import { formatDateTimeWithTimeZone, formatLabCalendarDate } from "../../../../utils/formatDate";
import { activityKindLabel, activityRoute } from "../equipmentStatus";
import type { EquipmentActivity, EquipmentItem, EquipmentUseStatus } from "../types/equipmentTypes";

export const secondLine = { display: "block", fontSize: 12, color: "text.secondary", fontWeight: 400 } as const;

export function UseStatusBadge({ status }: { status: EquipmentUseStatus }) {
  const { t } = useTranslation("inventory");
  return <StatusBadge status={status} label={t(`equipment.useStatus.${status}`)} />;
}

export function CalibrationDue({ item }: { item: EquipmentItem }) {
  const { t } = useTranslation("inventory");
  const theme = useTheme();
  if (!item.calibrationDueDate) {
    return <Box component="span" sx={{ color: "text.secondary" }}>{t("equipment.due.none")}</Box>;
  }
  const days = item.daysToCalibrationDue;
  const overdue = item.isCalibrationOverdue && days !== null && days < 0;
  const soon = !overdue && item.calibrationDueSoon && days !== null;
  const note = overdue
    ? t("equipment.due.overdueBy", { count: -days })
    : soon
      ? days === 0 ? t("equipment.due.today") : t("equipment.due.in", { count: days })
      : null;
  return (
    <>
      <Box component="span" sx={{ display: "block", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
        {formatLabCalendarDate(item.calibrationDueDate)}
      </Box>
      {note && (
        <Box
          component="span"
          sx={{
            ...secondLine,
            fontWeight: 600,
            whiteSpace: "nowrap",
            color: overdue ? theme.custom.status.detected.text : theme.custom.status.inconclusive.text
          }}
        >
          {overdue && <span aria-hidden="true">! </span>}
          {note}
        </Box>
      )}
    </>
  );
}

/** What is inside: the item's name, its code (a link where the app has a page for it) and what is done with it. */
export function ActivityItem({ activity }: { activity: EquipmentActivity }) {
  const { t } = useTranslation("inventory");
  const route = activityRoute(activity);
  const code = <Ltr>{activity.itemCode}</Ltr>;
  return (
    <>
      <Box component="span" sx={{ display: "block", fontWeight: 600 }}>{activity.itemName ?? t("equipment.notRecorded")}</Box>
      <Box component="span" sx={{ ...secondLine, fontFamily: monospaceFontFamily }}>
        {route ? <Link component={RouterLink} to={route} onClick={(e) => e.stopPropagation()} sx={{ display: "inline-block", minHeight: 24 }}>{code}</Link> : code}
      </Box>
    </>
  );
}

export function ActivityDescription({ activity }: { activity: EquipmentActivity }) {
  const { t } = useTranslation("inventory");
  const quantity = activity.quantity != null
    ? [activity.quantity, activity.quantityForm ? t(`equipment.storageForm.${activity.quantityForm}`, { defaultValue: activity.quantityForm }) : ""].join(" ").trim()
    : null;
  return (
    <>
      <Box component="span" sx={{ display: "block" }}>{activityKindLabel(activity, t)}</Box>
      {quantity && <Box component="span" sx={secondLine}>{quantity}</Box>}
    </>
  );
}

export function MediaCell({ activity }: { activity: EquipmentActivity }) {
  const { t } = useTranslation("inventory");
  if (!activity.mediaName && !activity.mediaLot) return <>—</>;
  return (
    <>
      <Box component="span" sx={{ display: "block" }}>{activity.mediaName ?? t("equipment.notRecorded")}</Box>
      {activity.mediaLot && <Box component="span" sx={secondLine}>{t("equipment.record.lot", { lot: activity.mediaLot })}</Box>}
    </>
  );
}

/** A working time (when something went in or came out) in local time with its zone, and who did it. */
export function WorkTime({ at, by, missing }: { at: string | null; by?: string | null; missing?: string }) {
  const { t } = useTranslation("inventory");
  return (
    <>
      <Box component="span" sx={{ display: "block", fontVariantNumeric: "tabular-nums" }}>
        {at ? formatDateTimeWithTimeZone(at) : missing ?? t("equipment.notRecorded")}
      </Box>
      {by !== undefined && <Box component="span" sx={secondLine}>{by ?? t(at ? "equipment.personNotRecorded" : "equipment.notRecorded")}</Box>}
    </>
  );
}
