import { useEffect, useState } from "react";
import { Button, Stack, Typography, useMediaQuery, useTheme } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { useTranslation } from "../../../../i18n";
import { frequencyLabel } from "../../../../components/configHierarchy";
import { formatChemistryLimit } from "../../../../components/configHierarchy/LimitPills";
import { MetaBadge, ToneBadge } from "../../../../components/StatusBadge";
import type { ExternalTestDefs } from "../../../../components/TestCodePicker";
import type { EditableCodesStatus } from "../../../../hooks/useEditableTestCodes";
import { useTestDefinitions } from "../../../../hooks/useTestDefinitions";
import { PlaceCard, PlaceTestsTable, type PlaceCardBadge, type PlaceTestRow } from "../../places";
import type { PlaceEntry } from "../../places";
import type { PointHealth, SamplingConfig, SamplingPoint } from "../waterConfigTypes";
import { classifyWaterTest, getWaterPointBadge, lockedLabNamesForPoint } from "./waterLimitHelpers";

interface Props {
  systemKey?: number | null;
  points: SamplingPoint[];
  getEntry: (pointId: number) => PlaceEntry<SamplingConfig>;
  healthByPoint: Record<number, PointHealth>;
  isCountTest: (code: string) => boolean;
  testName: (code: string) => string;
  testDefsError?: boolean;
  testDefsLoading?: boolean;
  testDefs?: ExternalTestDefs;
  canViewHistory?: boolean;
  onEdit: (point: SamplingPoint, opener?: HTMLElement | null) => void;
  onDelete: (point: SamplingPoint, opener?: HTMLElement | null) => void;
  onRetry: (pointId: number) => void;
  onHistory?: (point: SamplingPoint, opener?: HTMLElement | null) => void;
  onAdd: (opener?: HTMLElement | null) => void;
  addLabel: string;
  editableCodes?: Set<string>;
  editableCodesStatus?: EditableCodesStatus;
}

function WaterLocationListInner(props: Omit<Props, "testDefs"> & { testDefs: ExternalTestDefs }) {
  const {
    systemKey,
    points,
    getEntry,
    healthByPoint,
    isCountTest,
    testName,
    testDefsError = false,
    testDefsLoading = false,
    testDefs,
    canViewHistory = false,
    onEdit,
    onDelete,
    onRetry,
    onHistory,
    onAdd,
    addLabel,
    editableCodes,
    editableCodesStatus = "loaded"
  } = props;
  const { t } = useTranslation("labConfig");
  const { t: tCommon } = useTranslation("common");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("md"));
  const { options } = testDefs;
  const testDefsUnavailable = Boolean(testDefsError || testDefsLoading || testDefs.error || testDefs.loading);
  const ownershipUnknown = editableCodesStatus !== "loaded";

  const [expanded, setExpanded] = useState<Set<number>>(() => {
    const first = points[0];
    return first ? new Set([first.id]) : new Set();
  });
  const [expandedInitializedFor, setExpandedInitializedFor] = useState<number | null>(systemKey ?? null);

  // Auto-expand the first card when switching water systems (same pattern as EM and After Cleaning).
  useEffect(() => {
    if (systemKey == null || expandedInitializedFor === systemKey) return;
    const first = points[0];
    setExpanded(first ? new Set([first.id]) : new Set());
    setExpandedInitializedFor(systemKey);
  }, [systemKey, expandedInitializedFor, points]);

  const toggle = (id: number) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const labName = (code: string) =>
    options.find((o) => o.code === code)?.section?.name || t("water.list.otherLab");

  return (
    <Stack spacing={1.5}>
      {points.map((p) => {
        const entry = getEntry(p.id);
        const health = healthByPoint[p.id];
        const configs = entry.data;
        const isOpen = expanded.has(p.id);
        const assignedCodes = p.assignedTestCodes ?? [];

        const { knownNames, hasUnknownLab } = ownershipUnknown
          ? { knownNames: [] as string[], hasUnknownLab: false }
          : lockedLabNamesForPoint(assignedCodes, editableCodes, options);
        const hasLockedCodes = knownNames.length > 0 || hasUnknownLab;
        const freqText = frequencyLabel(p) || p.testingFrequency || "—";

        const badge: PlaceCardBadge | undefined = getWaterPointBadge(
          entry.status,
          Boolean(health?.noTests),
          Boolean(health && health.missingLimitCodes.length > 0),
          testDefsUnavailable,
          t
        );

        const cannotDeleteInfo = ownershipUnknown
          ? t("places.editableCodesUnknown")
          : hasLockedCodes
            ? knownNames.length === 0
              ? t("places.cannotDeleteUnknownLab")
              : hasUnknownLab
                ? t("water.list.cannotDeleteLabsAndOther", { labs: knownNames.join(", ") })
                : t("water.list.cannotDeleteLabs", {
                    labs: knownNames.join(", "),
                    defaultValue: `This point cannot be deleted: it has tests of the ${knownNames.join(", ")} laboratory.`
                  })
            : null;

        const rows: PlaceTestRow[] = assignedCodes.map((code) => {
          const def = options.find((o) => o.code === code);
          const cfg = configs.find((x) => x.testCode === code);
          const isLocked = !ownershipUnknown && editableCodes !== undefined && !editableCodes.has(code);
          const kind = classifyWaterTest(code, options, isCountTest, cfg, testDefsUnavailable);
          const isObservation = def?.workflowType === "Observation";
          const displayName = testName(code);

          const overrideFreq = p.labFrequencies?.find((lf) => lf.sectionId === (def?.section?.id ?? def?.sectionId));
          const rowFreq = overrideFreq ? (overrideFreq.description || frequencyLabel(overrideFreq) || freqText) : freqText;

          let alertCell: React.ReactNode = "—";
          let actionCell: React.ReactNode = "—";
          let limitCell: React.ReactNode = "—";
          const unitCell: React.ReactNode = cfg?.unit || "—";
          let phoneSummary: React.ReactNode = "—";

          if (cfg) {
            if (kind === "chemistry" || cfg.limitType) {
              const formatted = formatChemistryLimit(
                {
                  limitType: cfg.limitType,
                  lowerLimit: cfg.lowerLimit,
                  upperLimit: cfg.upperLimit,
                  expectedResultText: cfg.expectedResultText,
                  unit: null,
                  specLimit: cfg.specLimit
                },
                tCommon
              );
              limitCell = formatted;
              phoneSummary = cfg.unit ? `${formatted} ${cfg.unit}` : formatted;
            } else {
              alertCell = cfg.alertLimit || "—";
              actionCell = cfg.actionLimit || "—";
              limitCell = cfg.specLimit || "—";
              phoneSummary = `${cfg.alertLimit || "—"} / ${cfg.actionLimit || "—"} / ${cfg.specLimit || "—"}${cfg.unit ? ` ${cfg.unit}` : ""}`;
            }
          } else if (isObservation) {
            // Do not invent "Absent" when no limit is stored.
            limitCell = "—";
            phoneSummary = "—";
          } else if (kind === "count" && !testDefsUnavailable) {
            limitCell = (
              <ToneBadge
                tone="inconclusive"
                shape="warning"
                label={t("water.list.limitsNotSetChip")}
              />
            );
            phoneSummary = limitCell;
          }

          return {
            key: code,
            code,
            name: isObservation
              ? t("water.list.presenceSubtitle", { defaultValue: "Presence / absence" })
              : displayName !== code
                ? displayName
                : undefined,
            ownerLab: isLocked ? labName(code) : undefined,
            readOnly: isLocked,
            readOnlyLabel: isLocked ? (
              <MetaBadge locked label={t("water.panel.readOnly")} />
            ) : undefined,
            typeOrFrequency: rowFreq,
            alert: alertCell,
            action: actionCell,
            limit: limitCell,
            unit: unitCell,
            phoneSummaryLimit: phoneSummary
          };
        });

        const summaryParts: string[] = [];
        if (assignedCodes.length === 0) summaryParts.push(t("water.list.noTestsAssigned"));
        else summaryParts.push(t("water.list.testsConfigured", { count: assignedCodes.length, defaultValue: `${assignedCodes.length} test${assignedCodes.length === 1 ? "" : "s"} configured` }));
        if (freqText !== "—") summaryParts.push(freqText);

        return (
          <PlaceCard
            key={p.id}
            id={p.id}
            title={
              <>
                <Typography component="span" sx={{ fontFamily: "monospace", fontWeight: 700 }}>
                  {p.code}
                </Typography>
                {p.location ? ` · ${p.location}` : ""}
              </>
            }
            collapsedSummary={summaryParts.join(" · ")}
            badge={badge}
            loadState={entry.status}
            hasLoaded={entry.hasLoaded}
            expanded={isOpen}
            onToggleExpand={() => toggle(p.id)}
            showTestsLabel={t("places.showTests", { defaultValue: "Show tests" })}
            hideTestsLabel={t("places.hideTests", { defaultValue: "Hide tests" })}
            editLabel={t("water.list.editPoint", { defaultValue: "Edit point" })}
            editAriaLabel={t("water.list.editAria", { code: p.code })}
            deleteLabel={t("water.list.deleteShort", { defaultValue: "Delete" })}
            deleteAriaLabel={t("water.list.deleteAria", { code: p.code })}
            deleteDisabled={ownershipUnknown || hasLockedCodes}
            deleteDisabledReason={cannotDeleteInfo ?? undefined}
            onEdit={(opener) => onEdit(p, opener)}
            onDelete={(opener) => onDelete(p, opener)}
            onRetry={() => onRetry(p.id)}
            retryLabel={t("water.page.retry")}
            failedTitle={t("places.cardFailedTitle", { defaultValue: "Could not load the tests and limits for this sampling point." })}
            failedBody={t("places.cardFailedBody", { defaultValue: "Try again to check its limits. Do not assume this point has no tests." })}
            staleBannerText={t("places.staleBanner", { defaultValue: "Could not refresh tests and limits. Showing previously loaded values — not current. Edit and delete are locked until a refresh succeeds." })}
            lockedReasonText={t("places.lockedReason", { defaultValue: "Edit and delete are locked until this sampling point loads." })}
            infoBanner={cannotDeleteInfo}
            canViewHistory={canViewHistory}
            historyLabel={t("places.history", { defaultValue: "History" })}
            menuAriaLabel={t("places.menuAria", { name: p.code, defaultValue: `More actions for ${p.code}` })}
            onHistory={onHistory ? (opener) => onHistory(p, opener) : undefined}
          >
            <PlaceTestsTable
              rows={rows}
              emptyText={t("water.list.noTestsAssigned")}
              isPhone={isPhone}
              columnLabels={{
                test: t("places.columns.test", { defaultValue: "Test" }),
                owner: t("places.columns.owner", { defaultValue: "Owner" }),
                typeOrFrequency: t("water.list.headers.frequency"),
                alert: t("components.limitFields.alert", { ns: "common" }),
                action: t("components.limitFields.action", { ns: "common" }),
                limit: t("places.columns.limit", { defaultValue: "Limit" }),
                unit: t("components.limitFields.unit", { ns: "common" }),
                combinedLimit: t("places.columns.combinedLimit", { defaultValue: "Alert / Action / Limit" })
              }}
            />
          </PlaceCard>
        );
      })}

      <Button
        variant="outlined"
        startIcon={<AddIcon />}
        onClick={(e) => onAdd(e.currentTarget)}
        sx={{
          borderStyle: "dashed",
          minHeight: { xs: 44, sm: 40 },
          py: 1,
          textTransform: "none",
          fontWeight: 600
        }}
      >
        {addLabel}
      </Button>
    </Stack>
  );
}

function WaterLocationListWithHook(props: Omit<Props, "testDefs">) {
  const testDefs = useTestDefinitions();
  return <WaterLocationListInner {...props} testDefs={testDefs} />;
}

export function WaterLocationList({ testDefs, ...props }: Props) {
  if (testDefs) return <WaterLocationListInner {...props} testDefs={testDefs} />;
  return <WaterLocationListWithHook {...props} />;
}
