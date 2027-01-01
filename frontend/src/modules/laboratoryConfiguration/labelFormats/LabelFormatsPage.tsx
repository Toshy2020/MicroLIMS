import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Button,
  FormControl,
  FormHelperText,
  InputLabel,
  MenuItem,
  Select,
  TextField,
  Typography,
  useTheme
} from "@mui/material";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import axios from "axios";
import { toast } from "sonner";
import { i18n, useTranslation } from "../../../i18n";
import { FormDialog, LabPage, RegisterTable, type RegisterColumn } from "../../../components/lab";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { AuditHistoryDialog } from "../../../components/AuditHistoryDialog";
import { DraftGuard } from "../../../components/DraftGuard";
import { useDiscardGuard } from "../../../hooks/useDiscardGuard";
import { useOptionalAuth } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { mergeReloadedFields } from "../conflictMerge";
import { ENTITY_TYPE_LABELS } from "../../../components/labels/entityTypeLabels";
import {
  labelService,
  type LabelFormat,
  type LabelLayout
} from "../../../services/labelService";
import { getErrorMessage } from "../../../utils/errorMessage";

type FieldKey = "widthMm" | "heightMm" | "layout" | "defaultCopies";
type FieldErrors = Partial<Record<FieldKey, string>>;

interface EditFormState {
  widthMm: string;
  heightMm: string;
  layout: LabelLayout;
  defaultCopies: string;
}

const LAYOUT_OPTIONS: readonly LabelLayout[] = ["Standard", "Small"];

const FIELD_NAME_MAP: Record<string, FieldKey> = {
  widthmm: "widthMm",
  width: "widthMm",
  heightmm: "heightMm",
  height: "heightMm",
  layout: "layout",
  defaultcopies: "defaultCopies",
  copies: "defaultCopies"
};

function labelForEntityType(entityType: LabelFormat["entityType"]): string {
  return ENTITY_TYPE_LABELS[entityType] ?? entityType;
}

function toFormState(row: LabelFormat): EditFormState {
  return {
    widthMm: String(row.widthMm),
    heightMm: String(row.heightMm),
    layout: row.layout,
    defaultCopies: String(row.defaultCopies)
  };
}

function mapMessageToField(text: string): FieldKey | null {
  if (/\bwidth\b/i.test(text)) return "widthMm";
  if (/\bheight\b/i.test(text)) return "heightMm";
  if (/\blayout\b/i.test(text)) return "layout";
  if (/\bcopies\b/i.test(text)) return "defaultCopies";
  return null;
}

function extractFieldErrors(err: unknown): FieldErrors {
  if (!axios.isAxiosError(err)) return {};
  const data = err.response?.data as { message?: unknown; errors?: unknown } | undefined;
  const result: FieldErrors = {};

  if (data?.errors && typeof data.errors === "object" && !Array.isArray(data.errors)) {
    for (const [rawKey, rawVal] of Object.entries(data.errors as Record<string, unknown>)) {
      const mappedKey = FIELD_NAME_MAP[rawKey.trim().toLowerCase()];
      if (!mappedKey) continue;
      if (typeof rawVal === "string" && rawVal.trim()) {
        result[mappedKey] = rawVal.trim();
      } else if (Array.isArray(rawVal) && typeof rawVal[0] === "string" && rawVal[0].trim()) {
        result[mappedKey] = rawVal[0].trim();
      }
    }
    if (Object.keys(result).length > 0) return result;
  }

  if (Array.isArray(data?.errors)) {
    for (const item of data.errors) {
      if (typeof item !== "string" || !item.trim()) continue;
      const field = mapMessageToField(item);
      if (field && !result[field]) result[field] = item.trim();
    }
    if (Object.keys(result).length > 0) return result;
  }

  const status = err.response?.status;
  if ((status === 400 || status === 422) && typeof data?.message === "string" && data.message.trim()) {
    const field = mapMessageToField(data.message);
    if (field) result[field] = data.message.trim();
  }

  return result;
}

function parseFiniteNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

export function LabelFormatsPage() {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  const auth = useOptionalAuth();
  const canSeeHistory = auth?.permissions.includes(PERMISSIONS.AUDIT_VIEW) ?? false;

  const [formats, setFormats] = useState<LabelFormat[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<LabelFormat | null>(null);
  const [form, setForm] = useState<EditFormState>({
    widthMm: "",
    heightMm: "",
    layout: "Standard",
    defaultCopies: ""
  });
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [fieldConflicts, setFieldConflicts] = useState<Partial<Record<FieldKey, string>>>({});
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [reloadedNote, setReloadedNote] = useState(false);
  const [saving, setSaving] = useState(false);
  // The window cannot be closed while a reload runs, so a late answer never lands in another format's form.
  const [reloading, setReloading] = useState(false);
  const formRef = useRef(form);
  formRef.current = form;
  const [historyFor, setHistoryFor] = useState<LabelFormat | null>(null);

  const initialSnapshotRef = useRef<string>("");
  const abortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);

  const loadFormats = useCallback(async (): Promise<{ data: LabelFormat[] | null; error: string | null }> => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++requestSeqRef.current;

    setLoading(true);
    setLoadError(null);
    try {
      const data = await labelService.getFormats(controller.signal);
      if (seq !== requestSeqRef.current || controller.signal.aborted) return { data: null, error: null };
      setFormats(data);
      return { data, error: null };
    } catch (err) {
      if (seq !== requestSeqRef.current || controller.signal.aborted || axios.isCancel(err)) {
        return { data: null, error: null };
      }
      const message = getErrorMessage(err, i18n.t("labelFormats.loadError", { ns: "labConfig" }));
      setLoadError(message);
      return { data: null, error: message };
    } finally {
      if (seq === requestSeqRef.current && !controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadFormats();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadFormats]);

  const openEdit = useCallback((row: LabelFormat) => {
    const next = toFormState(row);
    setEditing(row);
    setForm(next);
    initialSnapshotRef.current = JSON.stringify(next);
    setFieldErrors({});
    setFieldConflicts({});
    setDialogError(null);
    setConflict(false);
    setReloadedNote(false);
  }, []);

  const isDirty = editing !== null && JSON.stringify(form) !== initialSnapshotRef.current;
  const forceClose = () => {
    if (saving) return;
    setEditing(null);
    setFieldConflicts({});
    setConflict(false);
    setReloadedNote(false);
  };
  const guard = useDiscardGuard(isDirty, forceClose);

  const handleReloadConflict = async () => {
    if (!editing || reloading) return;
    setReloading(true);
    const result = await loadFormats();
    setReloading(false);
    if (!result.data) {
      if (result.error) {
        setDialogError(result.error || t("labelFormats.reloadFailed"));
      }
      return;
    }
    const fresh = result.data.find((item) => item.id === editing.id);
    if (!fresh) {
      setDialogError(t("labelFormats.formatMissing"));
      return;
    }
    const before = JSON.parse(initialSnapshotRef.current) as EditFormState;
    const next = toFormState(fresh);
    const { merged, conflicts } = mergeReloadedFields(formRef.current, before, next);
    const nextFieldConflicts: Partial<Record<FieldKey, string>> = {};
    for (const c of conflicts) {
      const valueText =
        c.field === "layout"
          ? t(`labelFormats.layouts.${String(c.savedValue)}`, { defaultValue: String(c.savedValue) })
          : String(c.savedValue);
      nextFieldConflicts[c.field] = t("labelFormats.savedByOther", { value: valueText });
    }
    setForm(merged);
    setFieldConflicts(nextFieldConflicts);
    initialSnapshotRef.current = JSON.stringify(next);
    setEditing(fresh);
    setConflict(false);
    setDialogError(null);
    setReloadedNote(true);
  };

  const handleSave = async () => {
    if (!editing || conflict) return;
    const nextErrors: FieldErrors = {};
    const widthMm = parseFiniteNumber(form.widthMm);
    const heightMm = parseFiniteNumber(form.heightMm);
    const defaultCopies = parseFiniteNumber(form.defaultCopies);

    if (widthMm === null) nextErrors.widthMm = t("labelFormats.invalidNumber");
    if (heightMm === null) nextErrors.heightMm = t("labelFormats.invalidNumber");
    if (defaultCopies === null || !Number.isInteger(defaultCopies)) {
      nextErrors.defaultCopies = t("labelFormats.invalidWhole");
    }

    setFieldErrors(nextErrors);
    setFieldConflicts({});
    setDialogError(null);
    setConflict(false);
    setReloadedNote(false);
    if (Object.keys(nextErrors).length > 0 || widthMm === null || heightMm === null || defaultCopies === null) {
      return;
    }

    setSaving(true);
    try {
      await labelService.updateFormat(editing.id, editing.version, {
        widthMm,
        heightMm,
        layout: form.layout,
        defaultCopies
      });
      toast.success(t("labelFormats.updated", { type: labelForEntityType(editing.entityType) }));
      setEditing(null);
      await loadFormats();
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 409) {
        setConflict(true);
      } else {
        const serverFieldErrors = extractFieldErrors(err);
        if (Object.keys(serverFieldErrors).length > 0) {
          setFieldErrors(serverFieldErrors);
        } else {
          const message = getErrorMessage(err, t("labelFormats.updateError"));
          setDialogError(message);
          toast.error(message);
        }
      }
    } finally {
      setSaving(false);
    }
  };

  const columns = useMemo<RegisterColumn<LabelFormat>[]>(() => [
    {
      key: "entityType",
      label: t("labelFormats.columns.type"),
      sortable: true,
      render: (row) => labelForEntityType(row.entityType)
    },
    {
      key: "widthMm",
      label: t("labelFormats.columns.width"),
      numeric: true,
      sortable: true,
      render: (row) => t("labelFormats.mm", { value: row.widthMm })
    },
    {
      key: "heightMm",
      label: t("labelFormats.columns.height"),
      numeric: true,
      sortable: true,
      render: (row) => t("labelFormats.mm", { value: row.heightMm })
    },
    {
      key: "layout",
      label: t("labelFormats.columns.layout"),
      sortable: true,
      render: (row) => t(`labelFormats.layouts.${row.layout}`, { defaultValue: row.layout })
    },
    {
      key: "defaultCopies",
      label: t("labelFormats.columns.defaultLabels"),
      numeric: true,
      sortable: true,
      render: (row) => row.defaultCopies
    }
  ], [t]);

  return (
    <LabPage
      title={t("labelFormats.title")}
      subtitle={t("labelFormats.subtitle")}
    >
      <DraftGuard dirty={isDirty} />

      {!loading && loadError && (
        <LoadErrorAlert message={loadError} onRetry={() => void loadFormats()} />
      )}

      {!(loadError && !formats) && (
        <RegisterTable
          columns={columns}
          rows={formats ?? []}
          getRowId={(row) => row.id}
          rowActionsLabel={(row) => labelForEntityType(row.entityType)}
          loading={loading && !formats}
          onRowClick={openEdit}
          rowActions={(row) => [
            { label: t("labelFormats.editAction"), onClick: () => openEdit(row) },
            ...(canSeeHistory
              ? [{ label: t("labelFormats.historyAction"), onClick: () => setHistoryFor(row) }]
              : [])
          ]}
          empty={{
            title: t("labelFormats.emptyTitle"),
            description: t("labelFormats.emptyDesc")
          }}
        />
      )}

      <FormDialog
        open={editing !== null}
        title={editing ? t("labelFormats.dialogTitle", { type: labelForEntityType(editing.entityType) }) : t("labelFormats.dialogTitleGeneric")}
        onClose={guard.requestClose}
        onSubmit={() => void handleSave()}
        submitLabel={t("labelFormats.save")}
        submitDisabled={conflict}
        submitting={saving || reloading}
        error={dialogError}
      >
        {conflict && (
          <Alert
            severity="warning"
            icon={<WarningAmberIcon fontSize="small" />}
            role="alert"
            sx={{
              bgcolor: theme.custom.status.inconclusive.bg,
              color: theme.custom.status.inconclusive.text,
              border: `1px solid ${theme.custom.status.inconclusive.border}`
            }}
          >
            <Typography variant="body2" sx={{ fontWeight: 700 }}>
              {t("labelFormats.conflict")}
            </Typography>
            <Typography variant="body2" sx={{ mt: 0.5 }}>
              {t("labelFormats.conflictDesc")}
            </Typography>
            <Button
              size="small"
              variant="outlined"
              color="inherit"
              disabled={reloading}
              onClick={() => void handleReloadConflict()}
              sx={{ mt: 1, minHeight: { xs: 44, sm: 0 }, borderColor: theme.custom.status.inconclusive.border, fontWeight: 600 }}
            >
              {t("labelFormats.reloadLatest")}
            </Button>
          </Alert>
        )}

        {reloadedNote && (
          <Alert severity={Object.keys(fieldConflicts).length > 0 ? "warning" : "info"} role="status">
            {Object.keys(fieldConflicts).length > 0
              ? t("labelFormats.reloadedConflictNote")
              : t("labelFormats.reloadedNote")}
          </Alert>
        )}

        <TextField
          label={t("labelFormats.widthLabel")}
          type="number"
          size="small"
          fullWidth
          value={form.widthMm}
          onChange={(e) => {
            setForm((prev) => ({ ...prev, widthMm: e.target.value }));
            setFieldErrors((prev) => ({ ...prev, widthMm: undefined }));
          }}
          error={!!fieldErrors.widthMm}
          helperText={fieldErrors.widthMm ?? fieldConflicts.widthMm}
          slotProps={{ htmlInput: { step: "any" } }}
        />

        <TextField
          label={t("labelFormats.heightLabel")}
          type="number"
          size="small"
          fullWidth
          value={form.heightMm}
          onChange={(e) => {
            setForm((prev) => ({ ...prev, heightMm: e.target.value }));
            setFieldErrors((prev) => ({ ...prev, heightMm: undefined }));
          }}
          error={!!fieldErrors.heightMm}
          helperText={fieldErrors.heightMm ?? fieldConflicts.heightMm}
          slotProps={{ htmlInput: { step: "any" } }}
        />

        <FormControl fullWidth size="small" error={!!fieldErrors.layout}>
          <InputLabel id="label-format-layout-label">{t("labelFormats.layoutLabel")}</InputLabel>
          <Select
            labelId="label-format-layout-label"
            label={t("labelFormats.layoutLabel")}
            value={form.layout}
            onChange={(e) => {
              setForm((prev) => ({ ...prev, layout: e.target.value as LabelLayout }));
              setFieldErrors((prev) => ({ ...prev, layout: undefined }));
            }}
          >
            {LAYOUT_OPTIONS.map((option) => (
              <MenuItem key={option} value={option}>
                {t(`labelFormats.layouts.${option}`, { defaultValue: option })}
              </MenuItem>
            ))}
          </Select>
          {(fieldErrors.layout || fieldConflicts.layout) && (
            <FormHelperText>{fieldErrors.layout ?? fieldConflicts.layout}</FormHelperText>
          )}
        </FormControl>

        <TextField
          label={t("labelFormats.copiesLabel")}
          type="number"
          size="small"
          fullWidth
          value={form.defaultCopies}
          onChange={(e) => {
            setForm((prev) => ({ ...prev, defaultCopies: e.target.value }));
            setFieldErrors((prev) => ({ ...prev, defaultCopies: undefined }));
          }}
          error={!!fieldErrors.defaultCopies}
          helperText={fieldErrors.defaultCopies ?? fieldConflicts.defaultCopies}
        />
      </FormDialog>

      {guard.confirmation}

      <AuditHistoryDialog
        open={historyFor != null}
        onClose={() => setHistoryFor(null)}
        entityName="LabelFormat"
        entityId={historyFor?.id ?? null}
        recordName={historyFor ? labelForEntityType(historyFor.entityType) : undefined}
      />
    </LabPage>
  );
}
