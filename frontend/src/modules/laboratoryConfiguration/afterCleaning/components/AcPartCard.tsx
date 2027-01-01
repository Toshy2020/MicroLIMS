import { Box, Button, Chip, IconButton, Stack, Tooltip, Typography, useMediaQuery, useTheme } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import DeleteIcon from "@mui/icons-material/Delete";
import EditIcon from "@mui/icons-material/Edit";
import { useTranslation } from "../../../../i18n";
import { formatChemistryLimit } from "../../../../components/configHierarchy/LimitPills";
import { MetaBadge, Pill } from "../../../../components/StatusBadge";
import type { ExternalTestDefs } from "../../../../components/TestCodePicker";
import { useEditableTestCodes, type EditableCodesStatus } from "../../../../hooks/useEditableTestCodes";
import { useTestDefinitions } from "../../../../hooks/useTestDefinitions";
import { PlaceCard, PlaceTestsTable, type PlaceCardBadge, type PlaceLoadState, type PlaceTestRow } from "../../places";
import { type MachinePart, type PartConfig, acTestTypeLabel, isPathogenConfig, limitsToCheck } from "../acConfigTypes";

interface Props {
  part: MachinePart;
  configs: PartConfig[];
  testName: (code: string) => string;
  loadState?: PlaceLoadState;
  hasLoaded?: boolean;
  expanded?: boolean;
  canViewHistory?: boolean;
  onToggleExpand?: () => void;
  onRetry?: () => void;
  onHistory?: (opener?: HTMLElement | null) => void;
  onEditPart: (opener?: HTMLElement | null) => void;
  onDeletePart: (opener?: HTMLElement | null) => void;
  onAddCount: (opener?: HTMLElement | null) => void;
  onEditCount: (c: PartConfig, opener?: HTMLElement | null) => void;
  onDeleteCount: (c: PartConfig, opener?: HTMLElement | null) => void;
  onEditPathogens: (opener?: HTMLElement | null) => void;
  editableCodes?: Set<string>;
  editableCodesStatus?: EditableCodesStatus;
  testDefs?: ExternalTestDefs;
}

function AcPartCardInner(
  props: Omit<Props, "testDefs" | "editableCodesStatus"> & {
    testDefs: ExternalTestDefs;
    editableCodesStatus: EditableCodesStatus;
  }
) {
  const {
    part,
    configs,
    testName,
    loadState = "loaded",
    hasLoaded = true,
    expanded = true,
    canViewHistory = false,
    onToggleExpand = () => {},
    onRetry = () => {},
    onHistory,
    onEditPart,
    onDeletePart,
    onAddCount,
    onEditCount,
    onDeleteCount,
    onEditPathogens,
    editableCodes,
    editableCodesStatus,
    testDefs
  } = props;
  const { t } = useTranslation("labConfig");
  const { t: tCommon } = useTranslation("common");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("md"));
  const { options } = testDefs;
  const ownershipUnknown = editableCodesStatus !== "loaded";

  const counts = configs.filter((c) => !isPathogenConfig(c));
  const pathogens = configs.filter(isPathogenConfig);
  const empty = configs.length === 0;
  const isLocked = loadState !== "loaded";

  const labName = (code: string) => options.find((o) => o.code === code)?.section?.name || t("water.list.otherLab");

  let badge: PlaceCardBadge | undefined;
  if (loadState === "failed") {
    badge = { label: t("places.failedToLoad", { defaultValue: "Failed to load" }), tone: "detected", shape: "attention" };
  } else if (loadState === "loading") {
    badge = { label: t("afterCleaning.page.loading"), tone: "info", shape: "waiting" };
  } else if (empty) {
    badge = { label: t("afterCleaning.card.noTests"), tone: "inconclusive", shape: "warning" };
  } else if (limitsToCheck(configs) > 0) {
    badge = { label: t("afterCleaning.card.limitsToCheck", { count: limitsToCheck(configs) }), tone: "inconclusive", shape: "warning" };
  } else {
    badge = { label: t("afterCleaning.page.complete"), tone: "notDetected", shape: "done" };
  }

  const checkLimit = (limit: React.ReactNode) => (
    <Box>
      <Box>{limit}</Box>
      <Pill tone="inconclusive" shape="warning">{t("afterCleaning.card.checkLimit")}</Pill>
      <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{t("afterCleaning.card.checkLimitReason")}</Typography>
    </Box>
  );

  const rows: PlaceTestRow[] = configs.map((c) => {
    const isPath = isPathogenConfig(c);
    const isEditable = !ownershipUnknown && editableCodes !== undefined && editableCodes.has(c.testCode);
    const showOtherLabReadOnly = !ownershipUnknown && !isEditable;
    const def = options.find((o) => o.code === c.testCode);
    const isMethod = def?.workflowType === "HplcMethodAssay" || def?.workflowType === "IcpMethodAssay";
    const typeLabel = isPath
      ? t("afterCleaning.card.pathogenHeading")
      : t(`afterCleaning.sampleTypes.${c.testType}`, { defaultValue: acTestTypeLabel(c.testType) });

    let alertCell: React.ReactNode = "—";
    let actionCell: React.ReactNode = "—";
    let limitCell: React.ReactNode;
    const unitCell: React.ReactNode = c.unit || "—";
    let phoneSummary: React.ReactNode;

    if (isPath) {
      // Do not invent "Absent" when no limit is stored.
      limitCell = "—";
      phoneSummary = "—";
    } else if (isMethod) {
      limitCell = def?.workflowType === "HplcMethodAssay"
        ? t("afterCleaning.count.limitFromMethod")
        : t("afterCleaning.count.limitFromIcp");
      phoneSummary = limitCell;
    } else if (c.limitType) {
      const formatted = formatChemistryLimit(
        {
          limitType: c.limitType,
          lowerLimit: c.lowerLimit,
          upperLimit: c.upperLimit,
          expectedResultText: c.expectedResultText,
          unit: null,
          specLimit: c.specLimit
        },
        tCommon
      );
      limitCell = formatted;
      phoneSummary = c.unit ? `${formatted} ${c.unit}` : formatted;
    } else {
      alertCell = c.alertLimit || "—";
      actionCell = c.actionLimit || "—";
      limitCell = c.specLimit || "—";
      phoneSummary = `${c.alertLimit || "—"} / ${c.actionLimit || "—"} / ${c.specLimit || "—"}${c.unit ? ` ${c.unit}` : ""}`;
    }

    return {
      key: String(c.id),
      code: c.testCode,
      name: isPath
        ? (testName(c.testCode) !== c.testCode ? testName(c.testCode) : t("water.list.presenceSubtitle", { defaultValue: "Presence / absence" }))
        : testName(c.testCode) !== c.testCode
          ? testName(c.testCode)
          : undefined,
      ownerLab: showOtherLabReadOnly ? labName(c.testCode) : undefined,
      readOnly: showOtherLabReadOnly,
      readOnlyLabel: showOtherLabReadOnly ? <MetaBadge locked label={t("water.panel.readOnly")} /> : undefined,
      typeOrFrequency: typeLabel,
      group: !isPath && def?.cleaningTechnique
        ? <Chip size="small" variant="outlined" label={t(`afterCleaning.group.${def.cleaningTechnique}`)} />
        : "—",
      alert: alertCell,
      action: actionCell,
      limit: c.needsLimitCheck ? checkLimit(limitCell) : limitCell,
      unit: unitCell,
      phoneSummaryLimit: c.needsLimitCheck ? checkLimit(phoneSummary) : phoneSummary,
      trailingActions: !isPath && isEditable ? (
        <Stack direction="row" spacing={0.5} sx={{ justifyContent: "flex-end" }}>
          <Tooltip title={t("afterCleaning.card.editTest")}>
            <span>
              <IconButton
                size="small"
                disabled={isLocked}
                aria-label={t("afterCleaning.card.editTestAria", { type: c.testType, code: c.testCode })}
                onClick={(e) => onEditCount(c, e.currentTarget)}
                sx={{ minWidth: { xs: 44, sm: 32 }, minHeight: { xs: 44, sm: 32 } }}
              >
                <EditIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
          <Tooltip title={t("afterCleaning.card.removeTest")}>
            <span>
              <IconButton
                size="small"
                color="error"
                disabled={isLocked}
                aria-label={t("afterCleaning.card.removeTestAria", { type: c.testType, code: c.testCode })}
                onClick={(e) => onDeleteCount(c, e.currentTarget)}
                sx={{ minWidth: { xs: 44, sm: 32 }, minHeight: { xs: 44, sm: 32 } }}
              >
                <DeleteIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
        </Stack>
      ) : undefined
    };
  });

  const collapsedSummary = empty
    ? t("afterCleaning.card.noTests")
    : t("afterCleaning.card.summary", {
        counts: t("afterCleaning.card.countTests", { count: counts.length }),
        pathogens: t("afterCleaning.card.pathogenCount", { count: pathogens.length })
      });

  return (
    <PlaceCard
      id={part.id}
      title={part.name}
      collapsedSummary={collapsedSummary}
      badge={badge}
      loadState={loadState}
      hasLoaded={hasLoaded}
      expanded={expanded}
      onToggleExpand={onToggleExpand}
      showTestsLabel={t("places.showTests", { defaultValue: "Show tests" })}
      hideTestsLabel={t("places.hideTests", { defaultValue: "Hide tests" })}
      editLabel={t("afterCleaning.card.renamePart")}
      editAriaLabel={t("afterCleaning.card.editAria", { name: part.name })}
      deleteLabel={t("water.list.deleteShort", { defaultValue: "Delete" })}
      deleteAriaLabel={t("afterCleaning.card.deleteAria", { name: part.name })}
      onEdit={onEditPart}
      onDelete={onDeletePart}
      onRetry={onRetry}
      retryLabel={t("afterCleaning.page.retry")}
      failedTitle={t("places.partFailedTitle", { defaultValue: "Could not load the tests and limits for this part." })}
      failedBody={t("places.partFailedBody", { defaultValue: "Try again to check its tests. Do not assume this part has no tests." })}
      staleBannerText={t("places.staleBanner", { defaultValue: "Could not refresh tests and limits. Showing previously loaded values — not current. Edit and delete are locked until a refresh succeeds." })}
      lockedReasonText={t("places.partLockedReason", { defaultValue: "Edit and delete are locked until this part loads." })}
      canViewHistory={canViewHistory}
      historyLabel={t("places.history", { defaultValue: "History" })}
      menuAriaLabel={t("places.menuAria", { name: part.name, defaultValue: `More actions for ${part.name}` })}
      onHistory={onHistory}
    >
      <PlaceTestsTable
        rows={rows}
        emptyText={t("afterCleaning.card.noPathogens")}
        isPhone={isPhone}
        showActionsColumn={!isPhone}
        columnLabels={{
          test: t("places.columns.test", { defaultValue: "Test" }),
          owner: t("places.columns.owner", { defaultValue: "Owner" }),
          typeOrFrequency: t("afterCleaning.count.sampleType"),
          group: t("afterCleaning.group.label"),
          alert: t("components.limitFields.alert", { ns: "common" }),
          action: t("components.limitFields.action", { ns: "common" }),
          limit: t("places.columns.limit", { defaultValue: "Limit" }),
          unit: t("components.limitFields.unit", { ns: "common" }),
          combinedLimit: t("places.columns.combinedLimit", { defaultValue: "Alert / Action / Limit" }),
          actions: ""
        }}
        footerSlot={
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
            <Button
              size="small"
              variant="outlined"
              startIcon={<AddIcon />}
              disabled={isLocked || ownershipUnknown}
              onClick={(e) => onAddCount(e.currentTarget)}
              aria-label={t("afterCleaning.card.addCountAria", { name: part.name })}
              sx={{ minHeight: { xs: 44, sm: 32 }, textTransform: "none", fontWeight: 600, borderStyle: "dashed" }}
            >
              {t("afterCleaning.card.addCount")}
            </Button>
            <Button
              size="small"
              variant="outlined"
              startIcon={pathogens.length === 0 ? <AddIcon /> : <EditIcon />}
              disabled={isLocked || ownershipUnknown}
              onClick={(e) => onEditPathogens(e.currentTarget)}
              aria-label={t(pathogens.length === 0 ? "afterCleaning.card.pathogenAria_add" : "afterCleaning.card.pathogenAria_edit", { name: part.name })}
              sx={{ minHeight: { xs: 44, sm: 32 }, textTransform: "none", fontWeight: 600, borderStyle: "dashed" }}
            >
              {pathogens.length === 0 ? t("afterCleaning.card.addPathogens") : t("afterCleaning.card.editPathogens")}
            </Button>
          </Stack>
        }
      />
    </PlaceCard>
  );
}

function AcPartCardWithHooks(props: Props) {
  const testDefs = useTestDefinitions();
  const editable = useEditableTestCodes();
  return (
    <AcPartCardInner
      {...props}
      testDefs={props.testDefs ?? testDefs}
      editableCodes={props.editableCodesStatus !== undefined ? props.editableCodes : editable.editableCodes}
      editableCodesStatus={props.editableCodesStatus ?? editable.status}
    />
  );
}

export function AcPartCard(props: Props) {
  if (props.testDefs && props.editableCodesStatus !== undefined) {
    return <AcPartCardInner {...props} testDefs={props.testDefs} editableCodesStatus={props.editableCodesStatus} />;
  }
  return <AcPartCardWithHooks {...props} />;
}
