import { Button, IconButton, Stack, Tooltip, Typography, useMediaQuery, useTheme } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import DeleteIcon from "@mui/icons-material/Delete";
import EditIcon from "@mui/icons-material/Edit";
import { useTranslation } from "../../../../i18n";
import { type FrequencyColumns, frequencyLabel } from "../../../../components/configHierarchy";
import { MetaBadge } from "../../../../components/StatusBadge";
import { PlaceCard, PlaceTestsTable, type PlaceCardBadge, type PlaceLoadState, type PlaceTestRow } from "../../places";
import { type EmRoom, type RoomTestConfig, emTestTypeLabel } from "../emConfigTypes";
import { GradeChip } from "./GradeChip";

interface Props {
  room: EmRoom;
  deptFrequency?: FrequencyColumns;
  configs: RoomTestConfig[];
  loadState: PlaceLoadState;
  hasLoaded: boolean;
  expanded: boolean;
  canViewHistory?: boolean;
  onToggleExpand: () => void;
  onRetry: () => void;
  onHistory?: (opener?: HTMLElement | null) => void;
  onEditRoom: (opener?: HTMLElement | null) => void;
  onDeleteRoom: (opener?: HTMLElement | null) => void;
  onAddConfig: (opener?: HTMLElement | null) => void;
  onEditConfig: (c: RoomTestConfig, opener?: HTMLElement | null) => void;
  onDeleteConfig: (c: RoomTestConfig, opener?: HTMLElement | null) => void;
}

export function EmRoomCard({
  room,
  deptFrequency,
  configs,
  loadState,
  hasLoaded,
  expanded,
  canViewHistory = false,
  onToggleExpand,
  onRetry,
  onHistory,
  onEditRoom,
  onDeleteRoom,
  onAddConfig,
  onEditConfig,
  onDeleteConfig
}: Props) {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("md"));
  const empty = configs.length === 0;
  const isLocked = loadState !== "loaded";

  let badge: PlaceCardBadge | undefined;
  if (loadState === "failed") {
    badge = { label: t("places.failedToLoad", { defaultValue: "Failed to load" }), tone: "detected", shape: "attention" };
  } else if (loadState === "loading") {
    badge = { label: t("environmentalMonitoring.page.loading"), tone: "info", shape: "waiting" };
  } else if (empty) {
    badge = { label: t("environmentalMonitoring.room.noTests"), tone: "inconclusive", shape: "warning" };
  } else {
    badge = { label: t("environmentalMonitoring.page.complete"), tone: "notDetected", shape: "done" };
  }

  const freqText = frequencyLabel(room) || (deptFrequency && frequencyLabel(deptFrequency) ? t("environmentalMonitoring.room.fromDepartment", { frequency: frequencyLabel(deptFrequency) }) : "");

  const summaryParts: string[] = [];
  if (hasLoaded) {
    summaryParts.push(empty ? t("environmentalMonitoring.room.noTests") : t("environmentalMonitoring.room.testCount", { count: configs.length }));
  }
  if (freqText) summaryParts.push(freqText);

  const rows: PlaceTestRow[] = configs.map((c) => {
    const typeText = t(`environmentalMonitoring.testTypes.${c.testType}`, { defaultValue: emTestTypeLabel(c.testType) });
    return {
      key: String(c.id),
      code: c.testCode,
      name: typeText,
      typeOrFrequency: typeText,
      alert: c.alertLimit || "—",
      action: c.actionLimit || "—",
      limit: c.specLimit || "—",
      unit: c.unit || "—",
      phoneSummaryLimit: `${c.alertLimit || "—"} / ${c.actionLimit || "—"} / ${c.specLimit || "—"}${c.unit ? ` ${c.unit}` : ""}`,
      trailingActions: (
        <Stack direction="row" spacing={0.5} sx={{ justifyContent: "flex-end" }}>
          <Tooltip title={t("environmentalMonitoring.room.editTest")}>
            <span>
              <IconButton
                size="small"
                disabled={isLocked}
                aria-label={t("environmentalMonitoring.room.editTestAria", { type: emTestTypeLabel(c.testType), code: c.testCode })}
                onClick={(e) => onEditConfig(c, e.currentTarget)}
                sx={{ minWidth: { xs: 44, sm: 32 }, minHeight: { xs: 44, sm: 32 } }}
              >
                <EditIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
          <Tooltip title={t("environmentalMonitoring.room.deleteTest")}>
            <span>
              <IconButton
                size="small"
                color="error"
                disabled={isLocked}
                aria-label={t("environmentalMonitoring.room.deleteTestAria", { type: emTestTypeLabel(c.testType), code: c.testCode })}
                onClick={(e) => onDeleteConfig(c, e.currentTarget)}
                sx={{ minWidth: { xs: 44, sm: 32 }, minHeight: { xs: 44, sm: 32 } }}
              >
                <DeleteIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
        </Stack>
      )
    };
  });

  return (
    <PlaceCard
      id={room.id}
      title={
        <Stack useFlexGap direction="row" spacing={0.75} sx={{ alignItems: "center", flexWrap: "wrap" }}>
          <Typography component="span" sx={{ fontSize: 15, fontWeight: 700, overflowWrap: "anywhere" }}>
            {room.name}
          </Typography>
          <GradeChip grade={room.gradeClassification} />
          {room.kind === "LAF" && <MetaBadge label="LAF" />}
        </Stack>
      }
      collapsedSummary={summaryParts.join(" · ")}
      badge={badge}
      loadState={loadState}
      hasLoaded={hasLoaded}
      expanded={expanded}
      onToggleExpand={onToggleExpand}
      showTestsLabel={t("places.showTests", { defaultValue: "Show tests" })}
      hideTestsLabel={t("places.hideTests", { defaultValue: "Hide tests" })}
      editLabel={t("environmentalMonitoring.room.editRoom")}
      editAriaLabel={t("environmentalMonitoring.room.editAria", { name: room.name })}
      deleteLabel={t("water.list.deleteShort", { defaultValue: "Delete" })}
      deleteAriaLabel={t("environmentalMonitoring.room.deleteAria", { name: room.name })}
      onEdit={onEditRoom}
      onDelete={onDeleteRoom}
      onRetry={onRetry}
      retryLabel={t("environmentalMonitoring.page.retry")}
      failedTitle={t("places.roomFailedTitle", { defaultValue: "Could not load the tests and limits for this room." })}
      failedBody={t("places.roomFailedBody", { defaultValue: "Try again to check its tests. Do not assume this room has no tests." })}
      staleBannerText={t("places.staleBanner", { defaultValue: "Could not refresh tests and limits. Showing previously loaded values — not current. Edit and delete are locked until a refresh succeeds." })}
      lockedReasonText={t("places.roomLockedReason", { defaultValue: "Edit and delete are locked until this room loads." })}
      canViewHistory={canViewHistory}
      historyLabel={t("places.history", { defaultValue: "History" })}
      menuAriaLabel={t("places.menuAria", { name: room.name, defaultValue: `More actions for ${room.name}` })}
      onHistory={onHistory}
    >
      <PlaceTestsTable
        rows={rows}
        emptyText={t("environmentalMonitoring.room.emptyNote")}
        isPhone={isPhone}
        showActionsColumn={!isPhone}
        columnLabels={{
          test: t("places.columns.test", { defaultValue: "Test" }),
          typeOrFrequency: t("environmentalMonitoring.page.configColumns.testType"),
          alert: t("components.limitFields.alert", { ns: "common" }),
          action: t("components.limitFields.action", { ns: "common" }),
          limit: t("places.columns.limit", { defaultValue: "Limit" }),
          unit: t("components.limitFields.unit", { ns: "common" }),
          combinedLimit: t("places.columns.combinedLimit", { defaultValue: "Alert / Action / Limit" }),
          actions: ""
        }}
        footerSlot={
          <Button
            size="small"
            variant={empty ? "contained" : "outlined"}
            startIcon={<AddIcon />}
            disabled={isLocked}
            onClick={(e) => onAddConfig(e.currentTarget)}
            aria-label={t("environmentalMonitoring.room.addAria", { name: room.name })}
            sx={{ minHeight: { xs: 44, sm: 32 }, textTransform: "none", fontWeight: 600, borderStyle: empty ? undefined : "dashed" }}
          >
            {empty ? t("environmentalMonitoring.room.addFirst") : t("environmentalMonitoring.room.add")}
          </Button>
        }
      />
    </PlaceCard>
  );
}
