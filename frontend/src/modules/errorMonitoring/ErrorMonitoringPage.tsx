import { useRef, useState } from "react";
import { Alert } from "@mui/material";
import { LabPage } from "../../components/lab/LabPage";
import { LoadErrorAlert } from "../../components/LoadErrorAlert";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { useTranslation } from "../../i18n";
import { serverMessage } from "../../utils/errorMessage";
import { IncidentFilterBar } from "./components/IncidentFilterBar";
import { IncidentTable } from "./components/IncidentTable";
import { ErrorMonitoringService } from "./services/ErrorMonitoringService";
import type { IncidentFilterState, IncidentListItem } from "./types/errorMonitoringTypes";
import { INITIAL_INCIDENT_FILTERS } from "./types/errorMonitoringTypes";
import { useIncidentList } from "./useIncidentList";

export function ErrorMonitoringPage() {
  const { t } = useTranslation("errorMonitoring");
  const [filters, setFilters] = useState<IncidentFilterState>(INITIAL_INCIDENT_FILTERS);
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(25);
  const [expanded, setExpanded] = useState<IncidentListItem | null>(null);
  // Resolution notes typed in the open row and not yet saved.
  const [draft, setDraft] = useState<{ id: string; text: string } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const { data, error, loading, reload } = useIncidentList(filters, page, rowsPerPage);

  const notes = expanded && draft?.id === expanded.id ? draft.text : "";
  const dirty = notes.trim() !== "";

  // Everything that would take the open row off the screen goes through the discard question.
  const pending = useRef<() => void>(() => undefined);
  const guard = useDiscardGuard(dirty, () => {
    setDraft(null);
    pending.current();
  });
  const leaving = (go: () => void) => {
    pending.current = go;
    guard.requestClose();
  };

  const applyFilters = (next: IncidentFilterState) =>
    leaving(() => {
      setFilters(next);
      // A filter change with the old page number can land on a page that no
      // longer exists and show an empty table over a non-empty result.
      setPage(0);
      setExpanded(null);
    });

  const changeFilters = (next: IncidentFilterState) => {
    // A half-typed date reports "" again and again; with notes typed that must not ask.
    const keys = Object.keys(next) as (keyof IncidentFilterState)[];
    if (dirty && keys.every((key) => next[key] === filters[key])) return;
    applyFilters(next);
  };

  const handleExport = async () => {
    setExporting(true);
    setExportError(null);
    try {
      await ErrorMonitoringService.exportCsv(filters);
    } catch (err: unknown) {
      setExportError(serverMessage(err) ?? t("errors.export"));
    } finally {
      setExporting(false);
    }
  };

  const listed = data?.items ?? [];
  // A row with typed notes stays even when a refreshed list no longer has it.
  const items = expanded && dirty && !listed.some((i) => i.id === expanded.id) ? [...listed, expanded] : listed;

  return (
    <LabPage
      title={t("page.title")}
      subtitle={t("page.subtitle")}
      filters={
        <IncidentFilterBar
          filters={filters}
          onChange={changeFilters}
          onReset={() => applyFilters(INITIAL_INCIDENT_FILTERS)}
          onExport={handleExport}
          exporting={exporting}
          disabled={loading}
        />
      }
    >
      {exportError && <Alert severity="error" onClose={() => setExportError(null)}>{exportError}</Alert>}
      {actionError && <Alert severity="error" onClose={() => setActionError(null)}>{actionError}</Alert>}
      {error && <LoadErrorAlert message={error} onRetry={reload} />}

      {(!error || items.length > 0) && (
        <IncidentTable
          items={items}
          totalCount={data?.totalCount ?? 0}
          loading={loading && items.length === 0}
          page={page}
          rowsPerPage={rowsPerPage}
          expandedId={expanded?.id ?? null}
          notes={notes}
          onToggleExpand={(incident) => leaving(() => setExpanded(expanded?.id === incident.id ? null : incident))}
          onPageChange={(next) => leaving(() => setPage(next))}
          onRowsPerPageChange={(size) => leaving(() => { setRowsPerPage(size); setPage(0); })}
          onNotesChange={(id, text) => setDraft({ id, text })}
          onResolved={(id) => setDraft((current) => (current?.id === id ? null : current))}
          onChanged={reload}
          onActionFailed={setActionError}
        />
      )}
      {guard.confirmation}
    </LabPage>
  );
}
