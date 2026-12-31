import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Box, Button, Checkbox, Chip, LinearProgress, MenuItem, TextField, ToggleButton, ToggleButtonGroup, Tooltip,
  Typography, useMediaQuery, useTheme
} from "@mui/material";
import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import KeyboardArrowRightIcon from "@mui/icons-material/KeyboardArrowRight";
import SubdirectoryArrowRightIcon from "@mui/icons-material/SubdirectoryArrowRight";

import { DirectionalIcon } from "../../../components/DirectionalIcon";
import { Ltr } from "../../../components/Ltr";
import { categoryLabel } from "../../../components/StatusBadge";
import { RegisterTable, type RegisterColumn } from "../../../components/lab/RegisterTable";
import type { BulkAction } from "../../../components/lab/table/BulkActionBar";
import { exportRegisterRows, MAX_EXPORT_ROWS } from "../../../components/lab/table/exportRows";
import { TableToolbar } from "../../../components/lab/table/TableToolbar";
import type { RowSelection } from "../../../components/lab/table/useRowSelection";
import type { UseTableState } from "../../../components/lab/table/useTableState";
import { useAuth } from "../../../contexts/AuthContext";
import { useTranslation } from "../../../i18n";
import { PERMISSIONS } from "../../../routes/routes";
import type { LaboratorySection } from "../../../services/laboratorySectionService";
import { monospaceFontFamily } from "../../../theme/palette";
import { formatDateTimeWithTimeZone, formatLabCalendarDate } from "../../../utils/formatDate";
import { toast } from "sonner";
import { ReadOnlyItemDocumentsDialog } from "../../../components/ReadOnlyItemDocumentsDialog";
import { SampleStabilityChip } from "../../stability/SampleStabilityChip";
import { WaitingForQaChip } from "../../signatureRequests/SignatureRequestNotice";
import { ReceiveService } from "../services/ReceiveService";
import type { SampleRecord, TestOrderSummary } from "../types/receivingTypes";
import { RECEIVING_CATEGORIES, STATUS_GROUPS, type ReceivingRegisterData } from "../useReceivingRegister";
import { assignedAnalystsByTest, assignedAnalystsLabel } from "../utils/assignedAnalysts";
import { SampleActionMenu } from "./SampleActionMenu";
import { sampleExportColumns } from "./SampleRegisterTable";
import { TestStatusSummaryCell } from "./TestStatusSummaryCell";
import {
  NextActionControl, OverallSampleStatusBadge, SampleDocIndicator, dueLabel, effectiveTestStatus, nextActionFor,
  testSegmentTone, type NextActionCapabilities
} from "./registerShared";

// The receiving register: its own rows and phone cards. What a sample offers to do next, its status
// wording and its actions are the ones the workspaces use (registerShared, SampleActionMenu).

export interface ReceivingRegisterProps {
  data: ReceivingRegisterData;
  tableState: UseTableState;
  sections: LaboratorySection[];
  // Present only for a user who may export; rows are selectable for nothing else here.
  selection?: RowSelection<number>;
  legacyColumnsKey?: string;
  onViewSummary: (sample: SampleRecord) => void;
  onTestClick: (test: TestOrderSummary, sample: SampleRecord) => void;
  onPrepareSample: (sample: SampleRecord) => void;
  onViewReport: (sample: SampleRecord) => void;
  onViewAuditHistory: (sample: SampleRecord) => void;
  onEdit?: (sample: SampleRecord) => void;
  onVoid?: (sample: SampleRecord) => void;
  onChangeCustomer?: (sample: SampleRecord) => void;
  onAddLaboratory?: (sample: SampleRecord) => void;
  onSelectTests: (sample: SampleRecord) => void;
}

const TABLE_KEY = "samples.receiving";
const SORTABLE = ["item", "receivedAt", "sampleId", "category", "sampledBy", "batchControl", "assignedTo", "sampleStatus", "due"];
// A test counts towards "done" once it has a result on record.
const HAS_RESULT = new Set(["ResultEntered", "UnderReview", "PendingReview", "Reviewed", "Approved", "Completed", "Rejected"]);
const STATUS_COUNT_KEY = {
  Received: "received", InTesting: "inTesting", UnderReview: "underReview", UnderApproval: "underApproval", Approved: "approved"
} as const;

const one = (value: string | string[] | undefined): string => (Array.isArray(value) ? value[0] ?? "" : value ?? "");
const toggled = <T,>(set: ReadonlySet<T>, value: T): ReadonlySet<T> => {
  const next = new Set(set);
  if (!next.delete(value)) next.add(value);
  return next;
};

// Columns of the old stored choice carried into the table state once (see SampleRegisterTable).
function useLegacyColumns(key: string | undefined, tableState: UseTableState) {
  const { setColumns } = tableState;
  useEffect(() => {
    if (!key) return;
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return;
      localStorage.removeItem(key);
      if (localStorage.getItem(`microlims.table.${TABLE_KEY}`) !== null) return;
      const stored = JSON.parse(raw) as unknown;
      if (!Array.isArray(stored)) return;
      const names = stored.filter((k): k is string => typeof k === "string");
      // A choice saved before the Due column existed gets it once, by default.
      if (!names.includes("due") && !names.includes("due:off")) names.push("due");
      setColumns(["item", ...names.filter((n) => n !== "item")]);
    } catch {
      // Storage blocked or unreadable: the default columns apply.
    }
  }, [key, setColumns]);
}

// The customer is named only by the single-sample read, which answers who may change it.
function CustomerName({ sample }: { sample: SampleRecord }) {
  const { t } = useTranslation("receiving");
  const [name, setName] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const { sampleId, customerId, version } = sample;

  useEffect(() => {
    if (!customerId) return;
    let cancelled = false;
    ReceiveService.getSample(sampleId)
      .then((full) => {
        if (!cancelled) setName([full?.customerCode, full?.customerName].filter(Boolean).join(" · ") || "—");
      })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [sampleId, customerId, version]);

  if (!customerId) return <>{t("register.receiving.none")}</>;
  if (failed) return <>{t("register.receiving.customerFailed")}</>;
  return <>{name ?? "…"}</>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Box component="dt" sx={{ fontSize: 12, color: "text.secondary" }}>{label}</Box>
      <Box component="dd" sx={{ m: 0, fontSize: 13.5, overflowWrap: "anywhere" }}>{children}</Box>
    </Box>
  );
}

export function ReceivingRegister({
  data, tableState, sections, selection, legacyColumnsKey, onViewSummary, onTestClick, onPrepareSample, onViewReport,
  onViewAuditHistory, onEdit, onVoid, onChangeCustomer, onAddLaboratory, onSelectTests
}: ReceivingRegisterProps) {
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const { t } = useTranslation("receiving");
  const { t: tCommon } = useTranslation("common");
  const { permissions, role } = useAuth();
  const canCorrect = permissions.includes(PERMISSIONS.SAMPLES_CORRECT);
  const caps: NextActionCapabilities = {
    // Mirrors the server: only a Section Head or Supervisor chooses a periodic retest's tests.
    canSelectTests: canCorrect && (role === "SectionHead" || role === "Reviewer"),
    canAssign: false
  };
  useLegacyColumns(legacyColumnsKey, tableState);

  const [details, setDetails] = useState<ReadonlySet<string | number>>(() => new Set());
  const [openRetests, setOpenRetests] = useState<ReadonlySet<number>>(() => new Set());
  const [documentsOf, setDocumentsOf] = useState<SampleRecord | null>(null);

  const { filters, search, columns: chosen } = tableState.state;
  const type = one(filters.type);
  const status = one(filters.status);
  const laboratory = one(filters.laboratory);
  const filtered = Boolean(search.trim() || type || status || laboratory);
  const items = data.page?.items;

  // The page's rows, each retest under its original once that is opened.
  const { rows, levels, retestCounts } = useMemo(() => {
    const list = items ?? [];
    const present = new Set(list.map((s) => s.sampleId));
    const children = new Map<number, SampleRecord[]>();
    const top: SampleRecord[] = [];
    for (const sample of list) {
      const origin = sample.originSampleId;
      if (origin != null && present.has(origin)) children.set(origin, [...(children.get(origin) ?? []), sample]);
      else top.push(sample);
    }
    const flat: SampleRecord[] = [];
    const depth = new Map<number, number>();
    const add = (sample: SampleRecord, level: number) => {
      flat.push(sample);
      depth.set(sample.sampleId, level);
      if (openRetests.has(sample.sampleId)) (children.get(sample.sampleId) ?? []).forEach((c) => add(c, level + 1));
    };
    top.forEach((s) => add(s, 0));
    return { rows: flat, levels: depth, retestCounts: new Map([...children].map(([id, c]) => [id, c.length])) };
  }, [items, openRetests]);

  // Every row shown so far, so a selection made on another page can still be exported. Only selected
  // rows are read from it, and a new search or filter clears the selection.
  const seen = useRef(new Map<number, SampleRecord>());
  useEffect(() => {
    (items ?? []).forEach((sample) => seen.current.set(sample.sampleId, sample));
  }, [items]);

  const exportAction: BulkAction<string | number> = {
    key: "export-csv",
    label: tCommon("table.exportSelected"),
    permission: PERMISSIONS.DATA_EXPORT,
    run: async () => {
      if (!selection) return;
      if ((selection.allMatching ? data.page?.matchingCount ?? 0 : selection.selected.size) > MAX_EXPORT_ROWS) {
        toast.error(tCommon("table.exportLimit"), { duration: Infinity });
        return;
      }
      const picked = selection.allMatching
        ? await data.loadAllMatching()
        : [...selection.selected].map((id) => seen.current.get(Number(id))).filter((s): s is SampleRecord => Boolean(s));
      await exportRegisterRows({
        tableKey: TABLE_KEY,
        rows: picked,
        columns: sampleExportColumns(chosen, caps),
        getRowId: (s) => s.sampleId,
        filters,
        search,
        t: tCommon
      });
    }
  };

  const typeName = (category: string) => tCommon(`sampleCategoryFull.${category}`, { defaultValue: category });
  const causeName = (cause?: string | null) => (cause ? tCommon(`causeOfTesting.${cause}`, { defaultValue: cause }) : "—");

  const labName = (sectionId: number) => {
    const section = sections.find((s) => s.sectionId === sectionId);
    if (!section) return `Lab #${sectionId}`;
    return t(`newSamples.labShort.${section.sectionCode.toUpperCase()}`, { defaultValue: section.sectionName });
  };

  const checkboxLabel = (s: SampleRecord) => t("register.selectRowAria", { name: s.displayName, reference: s.referenceNumber });

  const reference = (sample: SampleRecord) => {
    const count = retestCounts.get(sample.sampleId) ?? 0;
    const open = openRetests.has(sample.sampleId);
    return (
      <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, flexWrap: "wrap", mt: 0.25, fontSize: 12, color: "text.secondary" }}>
        <Box component="span" sx={{ fontFamily: monospaceFontFamily }}><Ltr>{sample.referenceNumber}</Ltr></Box>
        <span>· {typeName(sample.category)}</span>
        <SampleStabilityChip stability={sample.stability} />
        <WaitingForQaChip requests={sample.waitingRequests} />
        {sample.originSampleId != null && <Chip size="small" variant="outlined" color="warning" label={t("register.retestChip")} />}
        {sample.oosGroupCode && (
          <Tooltip title={t("register.oosChainTooltip", { code: sample.oosGroupCode })}>
            <Chip size="small" variant="outlined" label={<Ltr>{sample.oosGroupCode}</Ltr>} sx={{ fontFamily: monospaceFontFamily }} />
          </Tooltip>
        )}
        {count > 0 && (
          <Chip
            size="small"
            variant="outlined"
            aria-expanded={open}
            icon={open
              ? <KeyboardArrowDownIcon />
              : <DirectionalIcon><KeyboardArrowRightIcon /></DirectionalIcon>}
            label={t("register.retestCount", { count })}
            onClick={() => setOpenRetests((prev) => toggled(prev, sample.sampleId))}
          />
        )}
      </Box>
    );
  };

  const name = (sample: SampleRecord) => (
    <Typography sx={{ fontWeight: 700, fontSize: 13.5, lineHeight: 1.3, overflowWrap: "anywhere" }}>{sample.displayName}</Typography>
  );

  const itemCell = (sample: SampleRecord) => {
    const level = levels.get(sample.sampleId) ?? 0;
    return (
      <Box sx={{ display: "flex", gap: 0.75, paddingInlineStart: `${level * 24}px`, minWidth: 180 }}>
        {level > 0 && (
          <DirectionalIcon>
            <SubdirectoryArrowRightIcon sx={{ fontSize: 16, color: "text.secondary" }} />
          </DirectionalIcon>
        )}
        <Box sx={{ minWidth: 0 }}>
          {name(sample)}
          {reference(sample)}
        </Box>
      </Box>
    );
  };

  const due = (sample: SampleRecord) =>
    sample.dueAt ? (
      <Tooltip title={t("register.dueTooltip", { date: formatDateTimeWithTimeZone(sample.dueAt) })}>
        <Box component="span" sx={{
          fontSize: 12,
          fontVariantNumeric: "tabular-nums",
          fontWeight: sample.isOverdue ? 700 : 500,
          color: sample.isOverdue ? theme.custom.status.detected.text : "text.secondary"
        }}>
          {dueLabel(sample.dueAt, sample.isOverdue)}
        </Box>
      </Tooltip>
    ) : <Box component="span" sx={{ fontSize: 12, color: "text.secondary" }}>—</Box>;

  const laboratories = (sample: SampleRecord) => {
    const tests = sample.assignedTests;
    const bySection = new Map<number, TestOrderSummary[]>();
    for (const test of tests) bySection.set(test.sectionId, [...(bySection.get(test.sectionId) ?? []), test]);
    const line = [...bySection]
      .map(([id, list]) => `${labName(id)} ${list.filter((x) => HAS_RESULT.has(effectiveTestStatus(x))).length}/${list.length}`)
      .join(" · ");
    return (
      <TestStatusSummaryCell
        sample={sample}
        onTestClick={onTestClick}
        onViewAllTests={onViewSummary}
        onPrepareSample={onPrepareSample}
        onSelectTests={onSelectTests}
        trigger={tests.length === 0 ? undefined : (
          <Box component="span" sx={{ display: "grid", gap: 0.5, minWidth: 130 }}>
            <Box component="span" sx={{ fontSize: 12, fontVariantNumeric: "tabular-nums" }}>{line}</Box>
            <Box component="span" aria-hidden="true" sx={{ display: "flex", gap: "2px", height: 6, maxWidth: 180 }}>
              {tests.map((test) => {
                const tone = testSegmentTone(effectiveTestStatus(test));
                return (
                  <Box component="span" key={test.testOrderId}
                    sx={{ flex: 1, borderRadius: "2px", bgcolor: theme.custom.status[tone].text, opacity: tone === "pending" ? 0.35 : 1 }} />
                );
              })}
            </Box>
          </Box>
        )}
      />
    );
  };

  const assigned = (sample: SampleRecord) => {
    const label = assignedAnalystsLabel(sample.assignedTests);
    return (
      <Box component="span" title={label ? assignedAnalystsByTest(sample.assignedTests) : undefined}
        sx={{ fontSize: 12.5, color: label ? "text.primary" : "text.secondary" }}>
        {label ?? t("register.unassigned")}
      </Box>
    );
  };

  const nextAction = (sample: SampleRecord) => (
    <NextActionControl
      sampleId={sample.sampleId}
      nextAction={nextActionFor(sample, caps, t, {
        selectTests: () => onSelectTests(sample),
        prepare: () => onPrepareSample(sample),
        summary: () => onViewSummary(sample),
        report: () => onViewReport(sample),
        test: (test) => { if (test) onTestClick(test, sample); }
      })}
    />
  );

  const actions = (sample: SampleRecord, menuOnly?: boolean) => (
    <SampleActionMenu
      sample={sample}
      menuOnly={menuOnly}
      onViewSummary={onViewSummary}
      onEdit={onEdit}
      onViewReport={onViewReport}
      onViewAuditHistory={onViewAuditHistory}
      onPrepareSample={onPrepareSample}
      onVoid={onVoid}
      onAddLaboratory={onAddLaboratory}
      onChangeCustomer={onChangeCustomer}
      onSelectTests={onSelectTests}
    />
  );

  const fields = (sample: SampleRecord) => (
    <Box component="dl" sx={{ m: 0, display: "grid", gap: 1.5, gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))" }}>
      <Field label={t("register.columns.receivedAt")}><Ltr>{formatDateTimeWithTimeZone(sample.receivedAt)}</Ltr></Field>
      <Field label={t("register.columns.sampledBy")}>{sample.sampledBy || "—"}</Field>
      <Field label={t("register.columns.cause")}>
        {causeName(sample.causeOfTesting)}
      </Field>
      <Field label={t("register.receiving.grade")}>{sample.grade || "—"}</Field>
      <Field label={t("register.receiving.quantity")}>{sample.sampleQuantity || "—"}</Field>
      <Field label={t("register.receiving.mfgDate")}>{sample.mfgDate ? formatLabCalendarDate(sample.mfgDate.slice(0, 10)) : "—"}</Field>
      <Field label={t("register.receiving.expDate")}>{sample.expDate ? formatLabCalendarDate(sample.expDate.slice(0, 10)) : "—"}</Field>
      {canCorrect && <Field label={t("register.receiving.customer")}><CustomerName sample={sample} /></Field>}
      <Field label={t("register.receiving.documents")}>
        {sample.itemId ? <SampleDocIndicator sample={sample} onOpenDocs={setDocumentsOf} /> : "—"}
      </Field>
      <Field label={t("register.receiving.sampleNumber")}><Ltr>#{sample.sampleId}</Ltr></Field>
      {sample.originReferenceNumber && (
        <Field label={t("register.receiving.retestOf")}><Ltr>{sample.originReferenceNumber}</Ltr></Field>
      )}
    </Box>
  );

  const show = new Set(chosen);
  const dueInStatus = show.has("due");
  const column = (key: string, label: string, render: (s: SampleRecord) => ReactNode): RegisterColumn<SampleRecord> =>
    ({ key, label, sortable: SORTABLE.includes(key), render });
  const columns: RegisterColumn<SampleRecord>[] = [
    column("item", t("register.receiving.columns.item"), itemCell),
    column("batchControl", t("register.receiving.columns.batchControl"), (s) => (
      <Box sx={{ fontFamily: monospaceFontFamily, overflowWrap: "anywhere" }}>
        <Box sx={{ fontSize: 13, fontWeight: 700 }}><Ltr>{s.batchNumber || "—"}</Ltr></Box>
        <Box sx={{ fontSize: 12, color: "text.secondary" }}><Ltr>{s.controlNumber || "—"}</Ltr></Box>
      </Box>
    )),
    // Status and due share one cell; with the status column hidden, Due stands alone.
    column("sampleStatus", show.has("due") ? t("register.receiving.columns.statusDue") : t("register.columns.sampleStatus"), (s) => (
      <Box sx={{ display: "grid", gap: 0.5, justifyItems: "start" }}>
        <OverallSampleStatusBadge status={s.status} />
        {(dueInStatus || s.isOverdue) && due(s)}
      </Box>
    )),
    column("tests", t("register.receiving.columns.tests"), laboratories),
    column("assignedTo", t("register.receiving.columns.assignedTo"), assigned),
    column("nextAction", t("register.receiving.columns.nextAction"), nextAction),
    column("receivedAt", t("register.columns.receivedAt"), (s) => <Ltr>{formatDateTimeWithTimeZone(s.receivedAt)}</Ltr>),
    column("sampleId", t("register.columns.sampleId"), (s) => <Ltr>#{s.sampleId}</Ltr>),
    column("category", t("register.columns.category"), (s) => categoryLabel(s.category, tCommon)),
    column("cause", t("register.columns.cause"), (s) =>
      causeName(s.causeOfTesting)),
    column("sampledBy", t("register.columns.sampledBy"), (s) => s.sampledBy || "—"),
    ...(show.has("sampleStatus") ? [] : [column("due", t("register.columns.due"), due)])
  ];

  const phoneCard = (sample: SampleRecord) => {
    const level = levels.get(sample.sampleId) ?? 0;
    const open = details.has(sample.sampleId);
    return (
      <Box sx={{
        display: "grid",
        gap: 0.75,
        paddingInlineStart: level > 0 || sample.isOverdue ? 1.25 : 0,
        marginInlineStart: level * 2,
        borderInlineStart: sample.isOverdue
          ? `4px solid ${theme.custom.status.detected.text}`
          : level > 0 ? `4px solid ${theme.palette.divider}` : undefined
      }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          {selection && (
            <Checkbox
              checked={selection.isSelected(sample.sampleId)}
              onChange={() => selection.toggle(sample.sampleId)}
              slotProps={{ input: { "aria-label": checkboxLabel(sample) } }}
              sx={{ p: 0.5 }}
            />
          )}
          <OverallSampleStatusBadge status={sample.status} />
          <Box sx={{ marginInlineStart: "auto" }}>{due(sample)}</Box>
        </Box>
        <Box>
          {name(sample)}
          {reference(sample)}
        </Box>
        <Box sx={{ fontSize: 12.5, overflowWrap: "anywhere" }}>
          {t("register.receiving.batch")} <Ltr>{sample.batchNumber || "—"}</Ltr> · {t("register.receiving.control")} <Ltr>{sample.controlNumber || "—"}</Ltr>
        </Box>
        <Box sx={{ display: "flex", alignItems: "flex-end", flexWrap: "wrap", gap: 1 }}>
          {laboratories(sample)}
          {assigned(sample)}
        </Box>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
          {nextAction(sample)}
          <Button size="small" variant="outlined" aria-expanded={open} sx={{ marginInlineStart: "auto" }}
            aria-label={t(open ? "register.receiving.hideDetails" : "register.receiving.showDetails", { reference: sample.referenceNumber })}
            onClick={() => setDetails((prev) => toggled(prev, sample.sampleId))}>
            {t("register.receiving.details")}
          </Button>
          {actions(sample, true)}
        </Box>
        {open && fields(sample)}
      </Box>
    );
  };

  const counts = data.page?.statusCounts;
  const statusOptions = [
    { value: "", label: t("register.receiving.all"), count: counts?.all },
    ...STATUS_GROUPS.map((value) => ({
      value: value as string,
      label: t(`register.sampleStatus.${value}`),
      count: counts?.[STATUS_COUNT_KEY[value]]
    }))
  ];

  const select = (field: "type" | "laboratory" | "status", label: string, value: string, options: { value: string; label: string }[]) => (
    <TextField
      select
      size="small"
      label={label}
      value={options.some((o) => o.value === value) ? value : ""}
      onChange={(e) => tableState.setFilter(field, e.target.value || null)}
      slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
      sx={{ minWidth: 150, flex: { xs: "1 1 100%", sm: "0 0 auto" } }}
    >
      {options.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
    </TextField>
  );

  return (
    <Box>
      {!isPhone && (
        <ToggleButtonGroup
          exclusive
          size="small"
          value={status}
          aria-label={t("register.receiving.statusFilter")}
          onChange={(_, value: string | null) => { if (value !== null) tableState.setFilter("status", value || null); }}
          sx={{ mb: 1.5, flexWrap: "wrap", bgcolor: "background.paper" }}
        >
          {statusOptions.map((o) => (
            <ToggleButton key={o.value} value={o.value} sx={{ textTransform: "none", gap: 0.75, px: 1.5 }}>
              {o.label}
              <Box component="span" sx={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{o.count ?? "—"}</Box>
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      )}
      {data.loading && data.page && <LinearProgress aria-label={t("register.receiving.updating")} />}
      <RegisterTable<SampleRecord>
        columns={columns}
        rows={rows}
        getRowId={(s) => s.sampleId}
        loading={data.loading && !data.page}
        empty={data.failed
          ? { title: t("toast.loadFailed") }
          : filtered
            ? {
              title: t("register.receiving.noMatch"),
              action: (
                <Button variant="outlined" onClick={() => tableState.applyState({ filters: {}, search: "" }, tableState.viewId)}>
                  {t("register.receiving.clearFilters")}
                </Button>
              )
            }
            : { title: t("register.receiving.noSamples") }}
        tableKey={TABLE_KEY}
        tableState={tableState}
        toolbar={
          <TableToolbar tableKey={TABLE_KEY} tableState={tableState} searchPlaceholder={t("register.receiving.searchPlaceholder")}>
            {isPhone && select("status", t("register.receiving.status"), status,
              statusOptions.map((o) => ({ value: o.value, label: `${o.label} (${o.count ?? "—"})` })))}
            {select("type", t("register.receiving.type"), type, [
              { value: "", label: t("register.receiving.all") },
              ...RECEIVING_CATEGORIES.map((c) => ({ value: c as string, label: tCommon(`sampleCategoryFull.${c}`) }))
            ])}
            {select("laboratory", t("register.receiving.laboratory"), laboratory, [
              { value: "", label: t("register.receiving.all") },
              ...sections.map((s) => ({ value: String(s.sectionId), label: s.sectionName }))
            ])}
          </TableToolbar>
        }
        rowSx={(sample) => ({
          bgcolor: (levels.get(sample.sampleId) ?? 0) > 0 ? "action.hover" : "inherit",
          "& > td:first-of-type": {
            boxShadow: sample.isOverdue
              ? `inset ${theme.direction === "rtl" ? "-4px" : "4px"} 0 0 ${theme.custom.status.detected.text}`
              : "none"
          }
        })}
        renderExpanded={fields}
        expandedIds={details}
        onToggleExpand={(id) => setDetails((prev) => toggled(prev, id))}
        expandLabel={(s) => ({
          expand: t("register.receiving.showDetails", { reference: s.referenceNumber }),
          collapse: t("register.receiving.hideDetails", { reference: s.referenceNumber })
        })}
        renderPhoneCard={phoneCard}
        trailingCell={{ label: t("register.actionsColumn"), render: (s) => actions(s) }}
        selection={selection}
        alwaysSelectable
        selectionLabels={{
          row: checkboxLabel,
          page: (count, allSelected) =>
            allSelected ? t("register.deselectAllPage", { count }) : t("register.selectAllPage", { count })
        }}
        bulkActions={selection ? [exportAction] : undefined}
        totalMatching={data.page?.matchingCount ?? 0}
        serverPaged={{
          totalCount: data.page?.totalCount ?? 0,
          sortableColumns: SORTABLE,
          onSortChange: tableState.setSort,
          sort: tableState.state.sort
        }}
      />

      <ReadOnlyItemDocumentsDialog
        open={Boolean(documentsOf)}
        itemId={documentsOf?.itemId ?? null}
        itemName={documentsOf?.displayName ?? ""}
        category={documentsOf?.category}
        onClose={() => setDocumentsOf(null)}
      />
    </Box>
  );
}
