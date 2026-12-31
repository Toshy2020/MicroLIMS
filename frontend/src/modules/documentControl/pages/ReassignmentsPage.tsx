import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Box, Button, CircularProgress, Link, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { Link as RouterLink } from "react-router-dom";
import { toast } from "sonner";
import { LabPage, RegisterTable, type RegisterColumn } from "../../../components/lab";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { useTranslation } from "../../../i18n";
import { monospaceFontFamily } from "../../../theme/palette";
import { getErrorMessage, serverMessage } from "../../../utils/errorMessage";
import { formatLabDate } from "../../../utils/formatDate";
import { ReassignDialog } from "../components/ReassignDialog";
import { phoneTarget } from "../documentControlStyles";
import { reassignmentService } from "../services/reassignmentService";
import type { ReassignmentItem, ReassignmentQueue } from "../types/reassignmentTypes";

const ALL = "all";

function daysSince(iso: string | null): number | null {
  if (!iso) return null;
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000));
}

// Document responsibilities held by deactivated users. Computed from the records on every load, never copied:
// the moment someone is reactivated or the item is handed over it drops off. Nothing is reassigned automatically;
// items waiting longer than the escalation period are flagged and the department's Section Heads are notified.
export function ReassignmentsPage() {
  const { t } = useTranslation("documentControl");
  const [queue, setQueue] = useState<ReassignmentQueue | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [department, setDepartment] = useState<string>(ALL);
  const [target, setTarget] = useState<ReassignmentItem | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setQueue(await reassignmentService.getQueue());
    } catch (e) {
      setError(serverMessage(e) ?? getErrorMessage(e, t("reassignments.loadError")));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { void load(); }, [load]);

  const departments = useMemo(() => {
    const seen = new Map<number, string>();
    queue?.items.forEach((i) => seen.set(i.departmentId, i.departmentName));
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [queue]);

  const items = (queue?.items ?? []).filter((i) => department === ALL || String(i.departmentId) === department);

  const documentCell = (i: ReassignmentItem) => (
    <Box>
      <Link component={RouterLink} to={`/document-control/documents/${i.documentMasterId}`}
        sx={{ fontFamily: monospaceFontFamily, fontWeight: 700, display: "inline-flex", alignItems: "center", minHeight: { xs: 44, sm: 24 } }}>
        {i.documentCode}
      </Link>
      <Typography variant="body2">{i.documentTitle}</Typography>
    </Box>
  );
  const holder = (i: ReassignmentItem) => (
    <Box>
      <Typography variant="body2">{i.holderName ?? i.holderLabel}</Typography>
      {i.holderName && <Typography variant="caption" sx={{ color: "text.secondary" }}>{i.holderLabel}</Typography>}
    </Box>
  );
  const since = (i: ReassignmentItem) => {
    const days = daysSince(i.inactiveSince);
    const count = days === null ? "" : t("reassignments.daysCount", { count: days });
    return (
      <Box>
        <Typography variant="body2" sx={i.isOverdue ? { color: "error.main", fontWeight: 700 } : undefined}>
          {i.isOverdue ? `! ${[count, t("reassignments.overdue")].filter(Boolean).join(" · ")}` : count || t("reassignments.unknown")}
        </Typography>
        {i.inactiveSince && <Typography variant="caption" sx={{ color: "text.secondary" }}>{formatLabDate(i.inactiveSince)}</Typography>}
      </Box>
    );
  };
  const reassignButton = (i: ReassignmentItem) => (
    <Button type="button" size="small" variant="outlined" sx={phoneTarget} onClick={() => setTarget(i)}
      aria-label={t("common.namedControl", { action: t("reassignments.reassign"), subject: `${i.documentCode}, ${i.roleNeeded}` })}>
      {t("reassignments.reassign")}
    </Button>
  );

  const columns: RegisterColumn<ReassignmentItem>[] = [
    { key: "document", label: t("reassignments.columns.document"), render: documentCell },
    { key: "revision", label: t("reassignments.columns.revision"), render: (i) => i.revisionNumber ?? "—" },
    { key: "role", label: t("reassignments.columns.roleNeeded"), render: (i) => i.roleNeeded },
    { key: "holder", label: t("reassignments.columns.heldBy"), render: holder },
    { key: "since", label: t("reassignments.columns.inactiveSince"), render: since },
    { key: "department", label: t("reassignments.columns.department"), render: (i) => i.departmentName },
    { key: "action", label: t("reassignments.columns.action"), render: reassignButton }
  ];

  return (
    <LabPage title={t("reassignments.title")} subtitle={t("reassignments.subtitle")}>
      {error && <LoadErrorAlert message={error} onRetry={() => void load()} />}

      {departments.length > 1 && (
        <TextField select size="small" label={t("reassignments.departmentLabel")} value={department}
          onChange={(e) => setDepartment(e.target.value)} sx={{ maxWidth: 320 }}>
          <MenuItem value={ALL}>{t("reassignments.allDepartments")}</MenuItem>
          {departments.map(([id, name]) => <MenuItem key={id} value={String(id)}>{name}</MenuItem>)}
        </TextField>
      )}

      {queue && !error && (
        <Alert severity={queue.overdue > 0 ? "warning" : "info"}>
          <strong>
            {queue.total === 0 ? t("reassignments.emptyQueue") : t("reassignments.queueSummary", { total: queue.total, overdue: queue.overdue })}
          </strong>
          {queue.total > 0 && ` ${t("reassignments.escalationNotice", { days: queue.escalationDays })}`}
        </Alert>
      )}

      {loading && !queue && <Box sx={{ display: "flex", justifyContent: "center", py: 6 }}><CircularProgress aria-label={t("reassignments.loadingAria")} /></Box>}
      {queue && !error && (
        <RegisterTable
          columns={columns}
          rows={items}
          getRowId={(i) => `${i.itemType}-${i.itemId}`}
          label={t("reassignments.tableAria")}
          empty={{ title: t("reassignments.emptyTable") }}
          renderPhoneCard={(i) => (
            <Stack spacing={0.5}>
              {documentCell(i)}
              <Typography variant="body2">
                {[i.roleNeeded, i.revisionNumber ? t("common.rev", { number: i.revisionNumber }) : null, i.departmentName].filter(Boolean).join(" · ")}
              </Typography>
              {holder(i)}
              {since(i)}
              <Box>{reassignButton(i)}</Box>
            </Stack>
          )}
        />
      )}

      <ReassignDialog
        key={target ? `${target.itemType}-${target.itemId}` : "none"}
        item={target}
        onClose={() => setTarget(null)}
        onReload={() => void load()}
        onReassigned={(item, user) => {
          setTarget(null);
          toast.success(t("reassignments.reassignedToast", { code: item.documentCode, role: item.roleNeeded, user: user.fullName }));
          void load();
        }}
      />
    </LabPage>
  );
}
