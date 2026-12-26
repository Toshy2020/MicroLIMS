import { useCallback, useState } from "react";
import {
  Box,
  Button,
  CircularProgress,
  Drawer,
  IconButton,
  Stack,
  Typography
} from "@mui/material";
import { DetailTable, type DetailColumn } from "../../../components/lab/DetailTable";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { StatusBadge } from "../../../components/StatusBadge";
import { formatLabCalendarDate, formatUtcDateTime } from "../../../utils/formatDate";
import { useGuardedFetch } from "../hooks/useGuardedFetch";
import CloseIcon from "@mui/icons-material/Close";
import { useHasPermission } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { workflowProfileService } from "../services/workflowProfileService";
import {
  workflowTypeLabel,
  type LiveWorkflowType,
  type WorkflowProfileVersion
} from "../types/workflowProfileTypes";
import { AddProfileVersionDialog } from "./AddProfileVersionDialog";
import { useTranslation } from "../../../i18n";

interface ProfileHistoryDrawerProps {
  open: boolean;
  onClose: () => void;
  workflowType: LiveWorkflowType;
  testCode: string | null;
  onChanged?: () => void;
}

const fmt = (n: number | null) => (n === null ? "-" : String(n));

// Every version of one scope, newest first. A test shows all of its own rows whatever
// type they were written under (the test may have been re-typed since).
export function ProfileHistoryDrawer({ open, onClose, workflowType, testCode, onChanged }: ProfileHistoryDrawerProps) {
  const { t } = useTranslation("kpi");
  const canConfigure = useHasPermission(PERMISSIONS.KPI_CONFIGURE_PROFILES);
  const [signing, setSigning] = useState<WorkflowProfileVersion | null>(null);

  const fetcher = useCallback(
    () => (open ? workflowProfileService.list(testCode ? { testCode } : { workflowType, defaultOnly: true }) : Promise.resolve([])),
    [open, workflowType, testCode]
  );
  const { data, loading, error, reload } = useGuardedFetch(fetcher, t("history.loadError"));
  const rows = data ?? [];
  const title = t("history.title", { scope: testCode ?? t("history.defaultScope", { type: workflowTypeLabel(workflowType) }) });

  const nowrap = { whiteSpace: "nowrap" } as const;
  const columns: DetailColumn<WorkflowProfileVersion>[] = [
    { key: "from", label: t("history.columns.effectiveFrom"), render: (r) => <Box component="span" sx={nowrap}>{formatLabCalendarDate(r.effectiveFrom)}</Box> },
    { key: "units", label: t("history.columns.workUnits"), numeric: true, render: (r) => fmt(r.workUnits) },
    { key: "target", label: t("history.columns.target"), numeric: true, render: (r) => fmt(r.targetAnalystDays) },
    { key: "status", label: t("history.columns.status"), render: (r) => <StatusBadge status={r.status} /> },
    { key: "reason", label: t("history.columns.reason"), minWidth: 140, render: (r) => r.reasonForChange },
    { key: "createdBy", label: t("history.columns.createdBy"), render: (r) => r.createdByName },
    {
      key: "signedBy",
      label: t("history.columns.signedBy"),
      render: (r) => (r.signedAt ? (
        <>
          {r.signedByName}
          <Typography variant="caption" sx={{ display: "block", ...nowrap }} color="text.secondary">
            {formatUtcDateTime(r.signedAt)}
          </Typography>
          <Typography variant="caption" sx={{ display: "block" }} color="text.secondary">
            {t("history.meaning", { meaning: r.signatureMeaningText })}
          </Typography>
        </>
      ) : t("history.notSigned"))
    },
    {
      key: "actions",
      label: t("history.columns.actions"),
      hiddenLabel: true,
      render: (r) => canConfigure && r.status === "Draft" && (
        <Button size="small" sx={nowrap} onClick={() => setSigning(r)}>
          {t("history.reviewAndSign")}
        </Button>
      )
    }
  ];

  return (
    <>
      {/* Opens from the Workflow Profiles dialog: on the default drawer layer it would sit behind that dialog. */}
      <Drawer anchor="right" open={open} onClose={onClose} sx={{ zIndex: (theme) => theme.zIndex.modal }}>
        <Box sx={{ width: { xs: "100vw", sm: 720, lg: 980 }, maxWidth: "100vw", p: 2 }}>
          <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", mb: 2 }}>
            <Typography variant="h6" component="h2" sx={{ minWidth: 0, overflowWrap: "anywhere" }}>{title}</Typography>
            <IconButton aria-label={t("history.close")} onClick={onClose}>
              <CloseIcon />
            </IconButton>
          </Stack>

          {error && <LoadErrorAlert message={error} onRetry={() => void reload()} />}
          {loading && <CircularProgress size={24} />}
          {!loading && !error && rows.length === 0 && (
            <Typography color="text.secondary">{t("history.none")}</Typography>
          )}

          {rows.length > 0 && <DetailTable label={title} columns={columns} rows={rows} getRowId={(r) => r.id} />}
        </Box>
      </Drawer>

      {signing && (
        <AddProfileVersionDialog
          open
          draft={signing}
          workflowType={signing.workflowType}
          testCode={signing.testCode}
          onClose={() => setSigning(null)}
          onDone={() => {
            void reload();
            onChanged?.();
          }}
        />
      )}
    </>
  );
}
