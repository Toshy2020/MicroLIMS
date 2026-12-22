import { Fragment, useMemo, useState, type RefObject } from "react";
import {
  Box,
  Button,
  Chip,
  Collapse,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Typography,
  useMediaQuery,
  useTheme
} from "@mui/material";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import KeyboardArrowUpIcon from "@mui/icons-material/KeyboardArrowUp";
import RestartAltIcon from "@mui/icons-material/RestartAlt";
import { Trans } from "react-i18next";
import { Ltr } from "../../../components/Ltr";
import { SectionTitle } from "../../../components/SectionTitle";
import { RegisterTable, type RegisterColumn } from "../../../components/lab/RegisterTable";
import { TableToolbar } from "../../../components/lab/table/TableToolbar";
import type { TableState } from "../../../components/lab/table/tableUrlCodec";
import { useTableState } from "../../../components/lab/table/useTableState";
import { useTranslation } from "../../../i18n";
import type { LaboratorySection } from "../../../services/laboratorySectionService";
import { useBenchMode } from "../../../theme/BenchModeContext";
import { monospaceFontFamily } from "../../../theme/palette";
import { statusLabel } from "../../../theme/statusTokens";
import { dueLabel } from "../components/SampleRegisterTable";
import type { SampleRecord } from "../types/receivingTypes";
import {
  formatUtcDateTime,
  isKnownPilotStatus,
  pilotNextActionText,
  pilotTestsProgressText,
  resolveLabEntries
} from "./pilotHelpers";
import { PilotStatusBadge } from "./PilotStatusBadge";

export const PILOT_TABLE_KEY = "samples.receivingPilot";

export const PILOT_REQUIRED_COLUMNS: readonly string[] = [
  "item",
  "batchControl",
  "laboratory",
  "sampleStatus"
];

const PILOT_IGNORED_PARAMS: readonly string[] = ["sample"];

const PILOT_TABLE_DEFAULTS: Partial<TableState> = {
  density: "comfortable",
  sort: { key: "receivedAt", direction: "desc" }
};

const CORE_NARROW_KEYS = new Set(["item", "batchControl", "laboratory", "sampleStatus"]);

export type PilotOpenerControl = "ref" | "open";

interface PilotRegisterProps {
  samples: SampleRecord[];
  sectionMap: ReadonlyMap<number, LaboratorySection>;
  sections: LaboratorySection[];
  loading: boolean;
  hasFailedCategories: boolean;
  onOpenSample: (sample: SampleRecord, triggerEl: HTMLElement | null, control: PilotOpenerControl) => void;
  headingContainerRef: RefObject<HTMLDivElement | null>;
}

function getFilterString(filters: Record<string, string | string[]>, key: string): string {
  const val = filters[key];
  return typeof val === "string" ? val : "";
}

export function PilotRegister({
  samples,
  sectionMap,
  sections,
  loading,
  hasFailedCategories,
  onOpenSample,
  headingContainerRef
}: PilotRegisterProps) {
  const theme = useTheme();
  const { t } = useTranslation(["receiving", "common"]);
  const { t: tCommon } = useTranslation("common");
  const { benchMode } = useBenchMode();
  const isBench = benchMode || Boolean(theme.custom?.bench);
  const isNarrow = useMediaQuery("(max-width:768px)");
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const minTarget = isBench ? 48 : 24;
  const listSeparator = tCommon("listSeparator", { defaultValue: ", " });

  const tableState = useTableState(PILOT_TABLE_KEY, PILOT_TABLE_DEFAULTS, {
    ignoreParams: PILOT_IGNORED_PARAMS,
    requiredColumns: PILOT_REQUIRED_COLUMNS
  });
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string | number>>(() => new Set());

  const statusFilter = getFilterString(tableState.state.filters, "sampleStatus");
  const labFilter = getFilterString(tableState.state.filters, "laboratory");
  const searchQuery = tableState.state.search.trim().toLowerCase();

  // Build exact status filter options from server data without collapsing or renaming unknown values.
  const statusOptions = useMemo(() => {
    const seen = new Set<string>();
    for (const s of samples) {
      if (s.status) seen.add(s.status);
    }
    if (statusFilter) seen.add(statusFilter);
    return Array.from(seen).sort((a, b) => a.localeCompare(b));
  }, [samples, statusFilter]);

  // Build laboratory filter options from loaded sections + any unknown IDs referenced by samples.
  const labOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const sec of sections) {
      map.set(String(sec.sectionId), sec.sectionName);
    }
    for (const s of samples) {
      for (const entry of resolveLabEntries(s, sectionMap)) {
        const key = String(entry.id);
        if (!map.has(key)) {
          map.set(key, entry.name);
        }
      }
    }
    if (labFilter && !map.has(labFilter)) {
      map.set(labFilter, `Lab #${labFilter}`);
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [sections, samples, sectionMap, labFilter]);

  const filteredSamples = useMemo(() => {
    return samples.filter((sample) => {
      if (statusFilter && sample.status !== statusFilter) {
        return false;
      }
      const labs = resolveLabEntries(sample, sectionMap);
      if (labFilter && !labs.some((l) => String(l.id) === labFilter)) {
        return false;
      }
      if (searchQuery) {
        const haystack = [
          sample.referenceNumber,
          sample.originReferenceNumber ?? "",
          sample.oosGroupCode ?? "",
          sample.displayName,
          sample.batchNumber ?? "",
          sample.controlNumber ?? "",
          ...labs.map((l) => l.name)
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(searchQuery)) {
          return false;
        }
      }
      return true;
    });
  }, [samples, statusFilter, labFilter, searchQuery, sectionMap]);

  const toggleExpand = (id: string | number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderDueContent = (sample: SampleRecord) => {
    if (!sample.dueAt) {
      return <Typography component="span" variant="body2" color="text.secondary">{t("pilot.row.noDue")}</Typography>;
    }
    const rel = dueLabel(sample.dueAt, sample.isOverdue);
    const utcText = formatUtcDateTime(sample.dueAt, false);
    return (
      <Stack spacing={0.25} sx={{ fontVariantNumeric: "tabular-nums" }}>
        {rel && (
          <Box
            sx={{
              display: "inline-flex",
              alignItems: "center",
              gap: 0.5,
              color: sample.isOverdue ? theme.custom.status.detected.text : "text.primary",
              fontWeight: sample.isOverdue ? 700 : 500,
              fontSize: 13
            }}
          >
            {sample.isOverdue && <WarningAmberIcon sx={{ fontSize: 15, flexShrink: 0 }} aria-hidden="true" />}
            <span>{rel}</span>
          </Box>
        )}
        <Typography component="span" variant="caption" color="text.secondary">
          <Ltr>{t("pilot.row.dueUtc", { date: utcText })}</Ltr>
        </Typography>
      </Stack>
    );
  };

  const renderTestsText = (sample: SampleRecord) => (
    <Typography component="span" variant="body2">
      {pilotTestsProgressText(sample, t, tCommon)}
    </Typography>
  );

  const renderNextActionText = (sample: SampleRecord) => {
    const text = pilotNextActionText(sample, t);
    return (
      <Typography component="span" variant="body2" color={text ? "text.primary" : "text.secondary"}>
        {text ?? t("pilot.row.noNextAction")}
      </Typography>
    );
  };

  const renderExpandedContent = (sample: SampleRecord) => (
    <Box
      sx={{
        display: "grid",
        gridTemplateColumns: { xs: "1fr", sm: "repeat(3, minmax(0, 1fr))" },
        gap: 1.5,
        py: 1,
        px: 1.5
      }}
    >
      <Box>
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", fontWeight: 600 }}>
          {t("pilot.columns.tests")}
        </Typography>
        {renderTestsText(sample)}
      </Box>
      <Box>
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", fontWeight: 600 }}>
          {t("pilot.columns.due")}
        </Typography>
        {renderDueContent(sample)}
      </Box>
      <Box>
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", fontWeight: 600 }}>
          {t("pilot.columns.nextAction")}
        </Typography>
        {renderNextActionText(sample)}
      </Box>
    </Box>
  );

  const renderLaboratoryCell = (sample: SampleRecord) => {
    const awaitingNoTests = sample.awaitingTestSelection && (sample.assignedTests?.length ?? 0) === 0;
    if (awaitingNoTests) {
      return (
        <Typography variant="body2" color="text.secondary">
          {t("pilot.row.labPendingSelection")}
        </Typography>
      );
    }
    const entries = resolveLabEntries(sample, sectionMap);
    if (entries.length === 0) {
      return <Typography variant="body2" color="text.secondary">{t("pilot.row.noLab")}</Typography>;
    }
    return (
      <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
        {entries.map((entry, idx) => (
          <Fragment key={entry.id}>
            {idx > 0 && listSeparator}
            {entry.known ? (
              entry.name
            ) : (
              <Trans
                i18nKey="pilot.row.unknownLab"
                ns="receiving"
                values={{ id: entry.id }}
                components={{ ltr: <Ltr>{null}</Ltr> }}
              />
            )}
          </Fragment>
        ))}
      </Typography>
    );
  };

  const renderReceivedUtc = (iso: string) => (
    <Typography component="span" variant="caption" color="text.secondary" sx={{ fontVariantNumeric: "tabular-nums" }}>
      <Ltr>{formatUtcDateTime(iso, false)}</Ltr>
    </Typography>
  );

  const allColumns: RegisterColumn<SampleRecord>[] = [
    {
      key: "item",
      label: t("pilot.columns.item"),
      sortable: true,
      sortValue: (s) => s.referenceNumber,
      render: (sample) => {
        const causeLabel = sample.causeOfTesting?.trim()
          ? tCommon(`causeOfTesting.${sample.causeOfTesting}`, { defaultValue: sample.causeOfTesting })
          : null;
        return (
          <Stack spacing={0.25} sx={{ minWidth: 0 }}>
            <Button
              type="button"
              variant="text"
              size="small"
              data-pilot-open-btn={sample.sampleId}
              onClick={(e) => onOpenSample(sample, e.currentTarget, "ref")}
              sx={{
                p: 0,
                minHeight: minTarget,
                minWidth: minTarget,
                justifyContent: "flex-start",
                textAlign: "start",
                fontWeight: 700,
                textTransform: "none",
                lineHeight: 1.3
              }}
            >
              <Box component="span" sx={{ fontFamily: monospaceFontFamily, overflowWrap: "anywhere" }}>
                <Ltr>{sample.referenceNumber}</Ltr>
              </Box>
            </Button>
            <Typography variant="body2" color="text.primary" sx={{ overflowWrap: "anywhere" }}>
              {sample.displayName}
            </Typography>
            {sample.originReferenceNumber && (
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
                <Trans
                  i18nKey="pilot.row.retestOf"
                  ns="receiving"
                  values={{ reference: sample.originReferenceNumber }}
                  components={{ ltr: <Ltr>{null}</Ltr> }}
                />
              </Typography>
            )}
            {sample.oosGroupCode && (
              <Typography variant="caption" color="text.secondary" sx={{ fontFamily: monospaceFontFamily }}>
                <Trans
                  i18nKey="pilot.row.oosGroup"
                  ns="receiving"
                  values={{ code: sample.oosGroupCode }}
                  components={{ ltr: <Ltr>{null}</Ltr> }}
                />
              </Typography>
            )}
            {(causeLabel || isNarrow) && (
              <Typography variant="caption" color="text.secondary">
                {causeLabel}
                {causeLabel && isNarrow ? " · " : ""}
                {isNarrow && (
                  <>
                    {t("pilot.row.receivedLabel")} <Ltr>{formatUtcDateTime(sample.receivedAt, false)}</Ltr>
                  </>
                )}
              </Typography>
            )}
          </Stack>
        );
      }
    },
    {
      key: "receivedAt",
      label: t("pilot.columns.receivedAt"),
      sortable: true,
      sortValue: (s) => new Date(s.receivedAt).getTime(),
      render: (sample) => renderReceivedUtc(sample.receivedAt)
    },
    {
      key: "batchControl",
      label: t("pilot.columns.batchControl"),
      sortable: true,
      sortValue: (s) => `${s.batchNumber ?? ""}|${s.controlNumber ?? ""}`,
      render: (sample) => (
        <Stack spacing={0.25} sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
          <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: "anywhere" }}>
            {t("pilot.row.batchPrefix")}{" "}
            <Box component="span" sx={{ fontFamily: monospaceFontFamily }}>
              <Ltr>{sample.batchNumber || t("pilot.summary.noValue")}</Ltr>
            </Box>
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
            {t("pilot.row.controlPrefix")}{" "}
            <Box component="span" sx={{ fontFamily: monospaceFontFamily }}>
              <Ltr>{sample.controlNumber || t("pilot.summary.noValue")}</Ltr>
            </Box>
          </Typography>
        </Stack>
      )
    },
    {
      key: "laboratory",
      label: t("pilot.columns.laboratory"),
      sortable: true,
      sortValue: (s) => {
        if (s.awaitingTestSelection && (s.assignedTests?.length ?? 0) === 0) return "";
        return resolveLabEntries(s, sectionMap).map((l) => l.name).join(", ");
      },
      render: (sample) => renderLaboratoryCell(sample)
    },
    {
      key: "sampleStatus",
      label: t("pilot.columns.sampleStatus"),
      sortable: true,
      sortValue: (s) => s.status,
      render: (sample) => <PilotStatusBadge status={sample.status} kind="sample" />
    },
    {
      key: "tests",
      label: t("pilot.columns.tests"),
      render: (sample) => renderTestsText(sample)
    },
    {
      key: "due",
      label: t("pilot.columns.due"),
      sortable: true,
      sortValue: (s) => (s.dueAt ? new Date(s.dueAt).getTime() : null),
      render: (sample) => renderDueContent(sample)
    },
    {
      key: "nextAction",
      label: t("pilot.columns.nextAction"),
      render: (sample) => renderNextActionText(sample)
    }
  ];

  // On narrow viewports (768px and 320px), keep core comparison columns visible
  // without mutating saved column preferences; secondary details live in the expanded row.
  const columns = isNarrow ? allColumns.filter((c) => CORE_NARROW_KEYS.has(String(c.key))) : allColumns;

  const hasActiveFilters = Boolean(statusFilter || labFilter || searchQuery);

  const statusDisplayLabel = (raw: string) =>
    isKnownPilotStatus(raw, "sample") ? statusLabel(raw, t) : raw;

  const activeLabLabel = labOptions.find((l) => l.id === labFilter)?.name ?? labFilter;

  const chipDeleteSx = {
    minHeight: minTarget,
    "& .MuiChip-deleteIcon": {
      fontSize: isBench ? 24 : 20,
      marginInlineEnd: 0.5,
      padding: isBench ? "12px" : "2px",
      minWidth: minTarget,
      minHeight: minTarget,
      boxSizing: "content-box"
    }
  } as const;

  const toolbar = (
    <Box>
      <TableToolbar
        tableKey={PILOT_TABLE_KEY}
        tableState={tableState}
        requiredColumns={PILOT_REQUIRED_COLUMNS}
        searchPlaceholder={t("pilot.toolbar.searchPlaceholder")}
        actions={
          <Box
            role="status"
            aria-live="polite"
            sx={{
              fontSize: 13,
              color: "text.secondary",
              fontVariantNumeric: "tabular-nums",
              whiteSpace: "nowrap",
              marginInlineEnd: 0.5
            }}
          >
            {t("pilot.toolbar.resultCount", { count: filteredSamples.length, total: samples.length })}
          </Box>
        }
      >
        <FormControl size="small" sx={{ minWidth: 160 }}>
          <InputLabel id="pilot-status-filter-label">{t("pilot.toolbar.statusFilter")}</InputLabel>
          <Select
            labelId="pilot-status-filter-label"
            label={t("pilot.toolbar.statusFilter")}
            value={statusFilter}
            onChange={(e) => tableState.setFilter("sampleStatus", e.target.value || null)}
            sx={{ minHeight: isBench ? 48 : undefined }}
          >
            <MenuItem value="">{t("pilot.toolbar.allStatuses")}</MenuItem>
            {statusOptions.map((st) => (
              <MenuItem key={st} value={st}>
                {statusDisplayLabel(st)}
              </MenuItem>
            ))}
          </Select>
        </FormControl>

        <FormControl size="small" sx={{ minWidth: 160 }}>
          <InputLabel id="pilot-lab-filter-label">{t("pilot.toolbar.labFilter")}</InputLabel>
          <Select
            labelId="pilot-lab-filter-label"
            label={t("pilot.toolbar.labFilter")}
            value={labFilter}
            onChange={(e) => tableState.setFilter("laboratory", e.target.value || null)}
            sx={{ minHeight: isBench ? 48 : undefined }}
          >
            <MenuItem value="">{t("pilot.toolbar.allLabs")}</MenuItem>
            {labOptions.map((opt) => (
              <MenuItem key={opt.id} value={opt.id}>
                {opt.name}
              </MenuItem>
            ))}
          </Select>
        </FormControl>

        {hasActiveFilters && (
          <Button
            type="button"
            size="small"
            variant="text"
            startIcon={<RestartAltIcon />}
            onClick={() => tableState.reset()}
            sx={{ minHeight: minTarget, minWidth: minTarget, textTransform: "none" }}
          >
            {t("pilot.toolbar.reset")}
          </Button>
        )}
      </TableToolbar>

      {hasActiveFilters && (
        <Stack
          direction="row"
          spacing={1}
          useFlexGap
          sx={{
            flexWrap: "wrap",
            px: 1.5,
            py: 1,
            borderBottom: "1px solid",
            borderColor: "divider",
            bgcolor: "background.default"
          }}
        >
          {searchQuery && (
            <Chip
              size="small"
              label={t("pilot.toolbar.chipSearch", { value: tableState.state.search.trim() })}
              onDelete={() => tableState.setSearch("")}
              sx={chipDeleteSx}
            />
          )}
          {statusFilter && (
            <Chip
              size="small"
              label={t("pilot.toolbar.chipStatus", { value: statusDisplayLabel(statusFilter) })}
              onDelete={() => tableState.setFilter("sampleStatus", null)}
              sx={chipDeleteSx}
            />
          )}
          {labFilter && (
            <Chip
              size="small"
              label={t("pilot.toolbar.chipLab", { value: activeLabLabel })}
              onDelete={() => tableState.setFilter("laboratory", null)}
              sx={chipDeleteSx}
            />
          )}
        </Stack>
      )}
    </Box>
  );

  const emptyState = hasActiveFilters
    ? {
        title: hasFailedCategories
          ? t("pilot.row.emptyFilteredIncomplete")
          : t("pilot.row.emptyTitle"),
        description: t("pilot.row.emptyDescription"),
        action: (
          <Button
            type="button"
            variant="outlined"
            onClick={() => tableState.reset()}
            sx={{ minHeight: minTarget, textTransform: "none" }}
          >
            {t("pilot.toolbar.reset")}
          </Button>
        )
      }
    : {
        title: hasFailedCategories
          ? t("pilot.row.emptyIncomplete")
          : t("pilot.row.emptyNoneReceived")
      };

  return (
    <Box component="section" aria-label={t("pilot.page.registerHeading")}>
      <Box ref={headingContainerRef} sx={{ "& h2": { mt: 0 } }}>
        <SectionTitle>{t("pilot.page.registerHeading")}</SectionTitle>
      </Box>
      <RegisterTable
        tableKey={PILOT_TABLE_KEY}
        tableState={tableState}
        columns={columns}
        rows={filteredSamples}
        getRowId={(s) => s.sampleId}
        loading={loading}
        toolbar={toolbar}
        scrollableRegionLabel={t("pilot.row.scrollRegionAria")}
        expandLabel={(sample) => ({
          expand: t("pilot.row.expandAria", { reference: sample.referenceNumber }),
          collapse: t("pilot.row.collapseAria", { reference: sample.referenceNumber })
        })}
        trailingCell={{
          label: t("pilot.columns.open"),
          render: (sample) => (
            <Button
              type="button"
              size="small"
              variant="outlined"
              data-pilot-row-action={sample.sampleId}
              aria-label={t("pilot.row.openAria", { reference: sample.referenceNumber })}
              onClick={(e) => onOpenSample(sample, e.currentTarget, "open")}
              sx={{
                minHeight: minTarget,
                minWidth: minTarget,
                px: 1.5,
                textTransform: "none",
                fontWeight: 600,
                whiteSpace: "nowrap"
              }}
            >
              {t("pilot.row.open")}
            </Button>
          )
        }}
        renderExpanded={isNarrow && !isPhone ? renderExpandedContent : undefined}
        expandedIds={isNarrow && !isPhone ? expandedIds : undefined}
        onToggleExpand={isNarrow && !isPhone ? toggleExpand : undefined}
        renderPhoneDetails={
          isPhone
            ? (sample) => {
                const isExpanded = expandedIds.has(sample.sampleId);
                return (
                  <Box sx={{ mt: 0.75 }}>
                    <Button
                      type="button"
                      size="small"
                      variant="text"
                      aria-expanded={isExpanded}
                      aria-label={
                        isExpanded
                          ? t("pilot.row.collapseAria", { reference: sample.referenceNumber })
                          : t("pilot.row.expandAria", { reference: sample.referenceNumber })
                      }
                      startIcon={isExpanded ? <KeyboardArrowUpIcon /> : <KeyboardArrowDownIcon />}
                      onClick={() => toggleExpand(sample.sampleId)}
                      sx={{ minHeight: minTarget, minWidth: minTarget, px: 0.5, textTransform: "none" }}
                    >
                      {t("pilot.row.details")}
                    </Button>
                    <Collapse in={isExpanded} unmountOnExit>
                      <Box sx={{ mt: 0.5, borderInlineStart: "2px solid", borderColor: "divider", paddingInlineStart: 1 }}>
                        {renderExpandedContent(sample)}
                      </Box>
                    </Collapse>
                  </Box>
                );
              }
            : undefined
        }
        empty={emptyState}
      />
    </Box>
  );
}
