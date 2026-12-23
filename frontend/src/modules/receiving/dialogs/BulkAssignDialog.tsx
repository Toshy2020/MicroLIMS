import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Divider,
  Stack,
  TextField,
  Typography,
  useTheme
} from "@mui/material";
import AssignmentIndIcon from "@mui/icons-material/AssignmentInd";
import { Trans } from "react-i18next";
import { FloatingDialog } from "../../../components/FloatingDialog";
import { Ltr } from "../../../components/Ltr";
import { i18n, useTranslation } from "../../../i18n";
import type { BulkAction } from "../../../components/lab/table/BulkActionBar";
import type { RowSelection } from "../../../components/lab/table/useRowSelection";
import { PERMISSIONS } from "../../../routes/routes";
import { getErrorMessage } from "../../../utils/errorMessage";
import { ReceiveService } from "../services/ReceiveService";
import type { AssignableUser, BulkAssignResult } from "../types/receivingTypes";
import { AnalystPicker } from "./AssignAnalystDialog";

// How many selected samples are asked for their analysts before giving up.
const MAX_OPTION_PROBES = 10;

export interface BulkAssignDialogProps {
  open: boolean;
  sampleIds: number[];
  selection?: RowSelection<number | string>;
  onSelectionChange?: (remainingSampleIds: number[]) => void;
  onClose: () => void;
  onAssigned?: (result: BulkAssignResult) => void;
}

export function bulkAssignAction(
  onOpen: (sampleIds: number[]) => void,
  label?: string
): BulkAction<string | number> {
  return {
    key: "assign-analyst",
    label: label ?? i18n.t("bulkAssign.actionLabel", { ns: "receiving" }),
    permission: PERMISSIONS.SAMPLES_ASSIGN_ANALYST,
    run: (ids) => {
      onOpen(ids.map((id) => Number(id)));
    }
  };
}

export const createBulkAssignAction = bulkAssignAction;

export function BulkAssignDialog({
  open,
  sampleIds,
  selection,
  onSelectionChange,
  onClose,
  onAssigned
}: BulkAssignDialogProps) {
  const theme = useTheme();
  const { t } = useTranslation("receiving");
  const [users, setUsers] = useState<AssignableUser[]>([]);
  const [analystUserId, setAnalystUserId] = useState<string>("");
  const [reason, setReason] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BulkAssignResult | null>(null);

  // The analysts a sample can take come from that sample's own open tests, so a sample with none (voided, closed,
  // outside the user's sections) offers nobody. The list is taken from the first selected sample that offers
  // someone; the dialog says so when it had to skip samples, or when none of them offers anyone.
  const [notice, setNotice] = useState<{ severity: "info" | "warning"; text: string } | null>(null);
  const idsKey = sampleIds.join(",");
  const wasOpenRef = useRef(false);

  const loadAnalysts = useCallback(async () => {
    const probe = idsKey ? idsKey.split(",").map(Number).slice(0, MAX_OPTION_PROBES) : [];
    if (probe.length === 0) return;
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      let skipped = 0;
      let found: AssignableUser[] = [];
      let foundFor: number | null = null;
      for (const sampleId of probe) {
        const loaded = await ReceiveService.getAssignmentOptions(sampleId);
        if (loaded.users.length > 0) {
          found = loaded.users;
          foundFor = sampleId;
          break;
        }
        skipped += 1;
      }
      setUsers(found);
      if (foundFor === null) {
        setNotice({
          severity: "warning",
          text:
            probe.length === 1
              ? t("bulkAssign.noneOpenSingle")
              : t("bulkAssign.noneOpenMultiple", { count: probe.length })
        });
      } else if (skipped > 0) {
        setNotice({
          severity: "info",
          text: t("bulkAssign.skippedSome", { count: skipped, sampleId: foundFor })
        });
      }
    } catch (err: unknown) {
      setUsers([]);
      setError(
        getErrorMessage(
          err,
          t("bulkAssign.loadFailed")
        )
      );
    } finally {
      setLoading(false);
    }
  }, [idsKey, t]);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setAnalystUserId("");
      setReason("");
      setError(null);
      setResult(null);
      void loadAnalysts();
    }
    wasOpenRef.current = open;
  }, [open, loadAnalysts]);

  const handleSubmit = async () => {
    if (!analystUserId || sampleIds.length === 0) return;
    setError(null);
    setSubmitting(true);

    try {
      const response = await ReceiveService.bulkAssign({
        sampleIds,
        analystUserId: Number(analystUserId),
        reason: reason.trim() || undefined
      });

      const refusedIds = response.rows
        .filter((row) => !row.assigned)
        .map((row) => row.sampleId);

      if (selection) {
        selection.clear();
        for (const id of refusedIds) {
          selection.toggle(id);
        }
      }
      onSelectionChange?.(refusedIds);
      onAssigned?.(response);
      setResult(response);
    } catch (err: unknown) {
      setError(getErrorMessage(err, t("bulkAssign.assignFailed")));
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  const refusedRows = result ? result.rows.filter((r) => !r.assigned) : [];

  return (
    <FloatingDialog
      open={open}
      busy={submitting}
      onClose={onClose}
      maxWidth="sm"
      titleSx={{ pb: 1, display: "flex", alignItems: "center", gap: 1 }}
      title={
        <Box component="span" sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          <AssignmentIndIcon sx={{ color: theme.palette.primary.main }} />
          <Typography variant="h6" component="span" sx={{ fontWeight: 700 }}>
            {result ? t("bulkAssign.titleResults") : t("bulkAssign.title")}
          </Typography>
        </Box>
      }
      actions={
        result ? (
          <Button onClick={onClose} variant="contained">
            {t("bulkAssign.close")}
          </Button>
        ) : (
          <>
            <Button onClick={onClose} disabled={submitting} variant="outlined">
              {t("bulkAssign.cancel")}
            </Button>
            <Button
              onClick={handleSubmit}
              disabled={submitting || loading || !analystUserId || sampleIds.length === 0}
              variant="contained"
              startIcon={submitting ? <CircularProgress size={16} /> : <AssignmentIndIcon />}
            >
              {submitting ? t("bulkAssign.assigning") : t("bulkAssign.confirm")}
            </Button>
          </>
        )
      }
    >
      {error && (
        <Alert
          severity="error"
          sx={{ mb: 2 }}
          action={
            <Button color="inherit" size="small" onClick={() => void loadAnalysts()}>
              {t("bulkAssign.retry")}
            </Button>
          }
        >
          {error}
        </Alert>
      )}

      {result ? (
        <Stack spacing={2}>
          <Alert severity={result.refusedCount > 0 ? "warning" : "success"}>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>
              <Trans
                i18nKey="bulkAssign.summary"
                ns="receiving"
                values={{ assigned: result.assignedCount, refused: result.refusedCount }}
                components={{ ltr: <Ltr>{null}</Ltr> }}
              />
            </Typography>
          </Alert>

          {refusedRows.length > 0 && (
            <Box
              sx={{
                p: 1.5,
                bgcolor: "background.default",
                borderRadius: 1.5,
                border: 1,
                borderColor: "divider"
              }}
            >
              <Typography variant="subtitle2" sx={{ mb: 1, fontWeight: 700 }}>
                <Trans
                  i18nKey="bulkAssign.refusedSamples"
                  ns="receiving"
                  values={{ count: refusedRows.length }}
                  components={{ ltr: <Ltr>{null}</Ltr> }}
                />
              </Typography>
              <Divider sx={{ mb: 1 }} />
              <Stack spacing={1}>
                {refusedRows.map((row) => (
                  <Box
                    key={row.sampleId}
                    sx={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "flex-start",
                      gap: 2
                    }}
                  >
                    <Typography variant="body2" sx={{ fontWeight: 700, flexShrink: 0 }}>
                      <Ltr>{row.referenceNumber}</Ltr>
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ textAlign: "end" }}>
                      {row.refusedReason}
                    </Typography>
                  </Box>
                ))}
              </Stack>
            </Box>
          )}
        </Stack>
      ) : (
        <Stack spacing={2}>
          <Box
            sx={{
              p: 1.5,
              bgcolor: "background.default",
              borderRadius: 1.5,
              border: 1,
              borderColor: "divider"
            }}
          >
            <Typography variant="body2" sx={{ fontWeight: 700 }}>
              <Trans
                i18nKey="bulkAssign.selectedCount"
                ns="receiving"
                count={sampleIds.length}
                values={{ count: sampleIds.length }}
                components={{ ltr: <Ltr>{null}</Ltr> }}
              />
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {t("bulkAssign.selectedHint")}
            </Typography>
          </Box>

          {notice && !loading && <Alert severity={notice.severity}>{notice.text}</Alert>}

          {loading ? (
            <Box sx={{ display: "flex", justifyContent: "center", py: 3 }}>
              <CircularProgress size={28} />
            </Box>
          ) : (
            <AnalystPicker
              labelId="bulk-assign-analyst-label"
              label={t("bulkAssign.pickerLabel")}
              value={analystUserId}
              users={users}
              onChange={setAnalystUserId}
            />
          )}

          <TextField
            fullWidth
            size="small"
            label={t("bulkAssign.reasonLabel")}
            placeholder={t("bulkAssign.reasonPlaceholder")}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            multiline
            rows={2}
          />
        </Stack>
      )}
    </FloatingDialog>
  );
}
