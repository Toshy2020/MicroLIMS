import { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import {
  Alert,
  Box,
  Button,
  Chip,
  Collapse,
  IconButton,
  Paper,
  Skeleton,
  Stack,
  TextField,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import HistoryIcon from "@mui/icons-material/History";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { LabPage } from "../../../components/lab";
import { ConfirmationDialog } from "../../../components/ConfirmationDialog";
import { AuditHistoryDialog } from "../../../components/AuditHistoryDialog";
import { DraftGuard } from "../../../components/DraftGuard";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { useOptionalAuth } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { useTranslation } from "../../../i18n";
import { getErrorMessage } from "../../../utils/errorMessage";
import { mergeReloadedFields } from "../conflictMerge";
import { masterDataOptions } from "../../../services/masterDataOptions";
import { ProductionStagesCard } from "./ProductionStagesCard";

interface NamedOption {
  id: number;
  version?: number;
  name: string;
}

interface NameListCardProps {
  title: string;
  usedFor: string;
  deleteNote: string;
  inputLabel: string;
  addPlaceholder: string;
  entityName: string;
  load: (signal?: AbortSignal) => Promise<NamedOption[]>;
  create: (name: string) => Promise<NamedOption>;
  update: (id: number, name: string, version?: number) => Promise<NamedOption>;
  remove: (id: number) => Promise<unknown>;
  onDraftChange: (dirty: boolean) => void;
}

// 44 px targets on the phone, compact on the desk.
const ROW_BUTTON_SX = { minWidth: { xs: 44, sm: 32 }, minHeight: { xs: 44, sm: 32 } } as const;

function NameListCard({
  title,
  usedFor,
  deleteNote,
  inputLabel,
  addPlaceholder,
  entityName,
  load,
  create,
  update,
  remove,
  onDraftChange
}: NameListCardProps) {
  const { t } = useTranslation("masterData");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const auth = useOptionalAuth();
  const canSeeHistory = auth?.permissions.includes(PERMISSIONS.AUDIT_VIEW) ?? false;

  const [list, setList] = useState<NamedOption[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [addName, setAddName] = useState("");
  const [editing, setEditing] = useState<NamedOption | null>(null);
  const [editName, setEditName] = useState("");
  const [editConflict, setEditConflict] = useState(false);
  const [savedByOther, setSavedByOther] = useState<{ name?: string }>({});
  // Asked before unsaved typing is dropped; "next" is the row whose Rename was pressed, if any.
  const [pendingDiscard, setPendingDiscard] = useState<{ next: NamedOption | null } | null>(null);

  const [pendingDelete, setPendingDelete] = useState<NamedOption | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [historyFor, setHistoryFor] = useState<NamedOption | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const editInputRef = useRef<HTMLInputElement>(null);
  const addInputRef = useRef<HTMLInputElement>(null);
  const deletedRef = useRef(false);
  const renameButtonsRef = useRef(new Map<number, HTMLButtonElement>());
  const afterDiscardRef = useRef<(() => void) | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const reload = useCallback(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setLoadError(null);
    return load(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return null;
        setList(data);
        return data;
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || axios.isCancel(err)) return null;
        setLoadError(getErrorMessage(err, t("receivingConfig.loadError", { title: title.toLowerCase() })));
        return null;
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
  }, [load, t, title]);

  useEffect(() => {
    void reload();
    return () => abortRef.current?.abort();
  }, [reload]);

  useEffect(() => {
    if (message?.ok) {
      const timer = setTimeout(() => setMessage(null), 3000);
      return () => clearTimeout(timer);
    }
  }, [message]);

  const isEditDirty = editing !== null && editName.trim() !== editing.name;

  const focusRenameButton = (id: number) => {
    requestAnimationFrame(() => renameButtonsRef.current.get(id)?.focus());
  };

  // The router supports one "leave this page?" guard at a time, so the page owns it for all its cards.
  const hasDraft = isEditDirty || addName.trim() !== "";
  useEffect(() => onDraftChange(hasDraft), [hasDraft, onDraftChange]);

  const startEdit = (o: NamedOption) => {
    setEditing(o);
    setEditName(o.name);
    setEditConflict(false);
    setSavedByOther({});
    setMessage(null);
    requestAnimationFrame(() => editInputRef.current?.focus());
  };

  const cancelEdit = () => {
    setEditing(null);
    setEditName("");
    setEditConflict(false);
    setSavedByOther({});
  };

  const requestEdit = (o: NamedOption) => {
    if (saving) return;
    if (editing?.id === o.id) {
      editInputRef.current?.focus();
      return;
    }
    if (isEditDirty) setPendingDiscard({ next: o });
    else startEdit(o);
  };

  const requestCancelEdit = () => {
    if (!editing || saving) return;
    if (isEditDirty) {
      setPendingDiscard({ next: null });
      return;
    }
    const id = editing.id;
    cancelEdit();
    focusRenameButton(id);
  };

  // Focus moves only after the question has closed, otherwise the dialog takes it back.
  const confirmDiscard = () => {
    if (!pendingDiscard || !editing) return;
    const id = editing.id;
    const next = pendingDiscard.next;
    if (next) {
      startEdit(next);
      afterDiscardRef.current = () => editInputRef.current?.focus();
    } else {
      cancelEdit();
      afterDiscardRef.current = () => renameButtonsRef.current.get(id)?.focus();
    }
    setPendingDiscard(null);
  };

  const handleAdd = async () => {
    const trimmed = addName.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    setMessage(null);
    try {
      await create(trimmed);
      setAddName("");
      setMessage({ text: t("receivingConfig.addedMsg", { name: trimmed }), ok: true });
      await reload();
    } catch (e: unknown) {
      setMessage({ text: getErrorMessage(e, t("receivingConfig.addError")), ok: false });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!editing || editConflict || saving) return;
    const trimmed = editName.trim();
    if (!trimmed) return;
    setSaving(true);
    setMessage(null);
    try {
      await update(editing.id, trimmed, editing.version);
      setMessage({ text: t("receivingConfig.renamedMsg", { name: trimmed }), ok: true });
      const renamedId = editing.id;
      cancelEdit();
      await reload();
      focusRenameButton(renamedId);
    } catch (e: unknown) {
      if (axios.isAxiosError(e) && e.response?.status === 409) {
        setEditConflict(true);
      } else {
        setMessage({ text: getErrorMessage(e, t("receivingConfig.renameError")), ok: false });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleReloadConflict = async () => {
    if (!editing || saving) return;
    setSaving(true);
    const freshList = await reload();
    setSaving(false);
    if (!freshList) return;
    const fresh = freshList.find((item) => item.id === editing.id);
    if (!fresh) {
      cancelEdit();
      setMessage({ text: t("receivingConfig.itemRemoved"), ok: false });
      return;
    }
    const { merged, conflicts } = mergeReloadedFields(
      { name: editName.trim() },
      { name: editing.name },
      { name: fresh.name }
    );
    setEditing(fresh);
    setEditName(merged.name);
    setSavedByOther(
      conflicts.length > 0 ? { name: t("receivingConfig.savedByOther", { value: fresh.name }) } : {}
    );
    setEditConflict(false);
  };

  const confirmDelete = async () => {
    if (!pendingDelete || deleting) return;
    const target = pendingDelete;
    setDeleting(true);
    setMessage(null);
    try {
      await remove(target.id);
      if (editing?.id === target.id) cancelEdit();
      deletedRef.current = true;
      setPendingDelete(null);
      setMessage({ text: t("receivingConfig.deletedMsg", { name: target.name }), ok: true });
      await reload();
    } catch (e: unknown) {
      setPendingDelete(null);
      setMessage({ text: getErrorMessage(e, t("receivingConfig.deleteError")), ok: false });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Paper
      variant="outlined"
      sx={{
        display: "flex",
        flexDirection: "column",
        borderRadius: 2,
        overflow: "hidden",
        borderColor: editing ? theme.palette.primary.main : "divider"
      }}
    >
      <Box
        sx={{
          px: 2,
          py: 1.5,
          borderBottom: "1px solid",
          borderColor: "divider",
          bgcolor: "background.default",
          display: "flex",
          alignItems: "center",
          gap: 1
        }}
      >
        <Typography component="h2" sx={{ fontSize: 16, fontWeight: 700, flex: 1 }}>
          {title}
        </Typography>
        <Chip
          size="small"
          variant="outlined"
          label={loading || loadError || !list ? t("common.dash") : list.length}
          sx={{ height: 22, fontSize: 12, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}
        />
      </Box>

      <Box sx={{ p: 2, display: "flex", flexDirection: "column", gap: 1.5, flex: 1 }}>
        <Typography variant="caption" sx={{ color: "text.secondary", lineHeight: 1.5 }}>
          {usedFor}
        </Typography>

        {editing ? (
          <Box
            sx={{
              p: 1.5,
              borderRadius: 1.5,
              border: `1px solid ${theme.palette.primary.main}`,
              bgcolor: theme.custom.status.purple.bg,
              display: "flex",
              flexDirection: "column",
              gap: 1.25
            }}
          >
            <Typography variant="body2" sx={{ fontWeight: 700 }}>
              {t("receivingConfig.renameLabel", { name: editing.name })}
            </Typography>
            {editConflict && (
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
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {t("receivingConfig.conflictTitle")}
                </Typography>
                <Button
                  size="small"
                  variant="outlined"
                  color="inherit"
                  disabled={saving}
                  onClick={() => void handleReloadConflict()}
                  sx={{ mt: 0.75, minHeight: { xs: 44, sm: 0 }, borderColor: theme.custom.status.inconclusive.border }}
                >
                  {t("receivingConfig.reloadLatest")}
                </Button>
              </Alert>
            )}
            <TextField
              inputRef={editInputRef}
              size="small"
              fullWidth
              label={inputLabel}
              value={editName}
              helperText={savedByOther.name}
              slotProps={{ htmlInput: { readOnly: saving } }}
              onChange={(e) => setEditName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleSaveEdit();
                }
                if (e.key === "Escape") requestCancelEdit();
              }}
            />
            <Stack direction="row" spacing={1} sx={{ justifyContent: "flex-end" }}>
              <Button size="small" color="inherit" sx={{ minHeight: { xs: 44, sm: 0 } }} onClick={requestCancelEdit} disabled={saving}>
                {t("common.cancel")}
              </Button>
              <Button
                size="small"
                variant="contained"
                sx={{ minHeight: { xs: 44, sm: 0 } }}
                onClick={() => void handleSaveEdit()}
                disabled={!editName.trim() || saving || editConflict}
              >
                {t("common.save")}
              </Button>
            </Stack>
          </Box>
        ) : (
          <Stack direction="row" spacing={1} sx={{ alignItems: "flex-start" }}>
            <TextField
              size="small"
              fullWidth
              label={inputLabel}
              placeholder={addPlaceholder}
              value={addName}
              inputRef={addInputRef}
              onChange={(e) => setAddName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleAdd();
                }
              }}
            />
            <Button
              size="small"
              variant="outlined"
              startIcon={<AddIcon />}
              onClick={() => void handleAdd()}
              disabled={!addName.trim() || saving}
              sx={{ mt: 0.25, whiteSpace: "nowrap", minHeight: { xs: 44, sm: 36 } }}
            >
              {t("receivingConfig.add")}
            </Button>
          </Stack>
        )}

        <Collapse in={message != null} unmountOnExit>
          <Alert
            severity={message?.ok ? "success" : "error"}
            role={message?.ok ? "status" : "alert"}
            onClose={() => setMessage(null)}
            sx={{ py: 0.25, fontSize: 13 }}
          >
            {message?.text}
          </Alert>
        </Collapse>

        {loadError && <LoadErrorAlert message={loadError} onRetry={() => void reload()} />}

        {!(loadError && !list) && (
          <Box sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1.5, overflow: "hidden" }}>
            {loading && !list ? (
              <Stack spacing={0.5} sx={{ p: 1.5 }}>
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} variant="rounded" height={34} />
                ))}
              </Stack>
            ) : !list || list.length === 0 ? (
              <Typography sx={{ p: 2, fontSize: 13, color: "text.secondary", fontStyle: "italic" }}>
                {t("receivingConfig.emptyList")}
              </Typography>
            ) : (
              list.map((o, idx) => {
                const isEditing = editing?.id === o.id;
                return (
                  <Box
                    key={o.id}
                    sx={{
                      display: "flex",
                      alignItems: "center",
                      gap: 1,
                      pl: isEditing ? 1.25 : 1.75,
                      pr: 0.75,
                      py: 0.5,
                      minHeight: isPhone ? 48 : 42,
                      borderTop: idx === 0 ? "none" : "1px solid",
                      borderColor: "divider",
                      borderLeft: isEditing ? `3px solid ${theme.palette.primary.main}` : "none",
                      bgcolor: isEditing ? theme.custom.status.purple.bg : "transparent"
                    }}
                  >
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontSize: 13, fontWeight: isEditing ? 700 : 400, wordBreak: "break-word" }}>
                        {o.name}
                      </Typography>
                      {isEditing && (
                        <Typography variant="caption" sx={{ color: theme.palette.primary.main, fontWeight: 700 }}>
                          {t("receivingConfig.editingBadge")}
                        </Typography>
                      )}
                    </Box>
                    {canSeeHistory && (
                      <Tooltip title={t("receivingConfig.historyTooltip")}>
                        <IconButton
                          size="small"
                          aria-label={t("receivingConfig.historyAria", { name: o.name })}
                          onClick={() => setHistoryFor(o)}
                          sx={ROW_BUTTON_SX}
                        >
                          <HistoryIcon sx={{ fontSize: 17 }} />
                        </IconButton>
                      </Tooltip>
                    )}
                    <Tooltip title={t("receivingConfig.renameTooltip")}>
                      <IconButton
                        size="small"
                        aria-label={t("receivingConfig.renameAria", { name: o.name })}
                        ref={(el) => {
                          if (el) renameButtonsRef.current.set(o.id, el);
                          else renameButtonsRef.current.delete(o.id);
                        }}
                        onClick={() => requestEdit(o)}
                        sx={ROW_BUTTON_SX}
                      >
                        <EditOutlinedIcon sx={{ fontSize: 17 }} />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title={t("receivingConfig.deleteTooltip")}>
                      <IconButton
                        size="small"
                        aria-label={t("receivingConfig.deleteAria", { name: o.name })}
                        onClick={() => setPendingDelete(o)}
                        sx={{ ...ROW_BUTTON_SX, color: "text.secondary", "&:hover": { color: theme.palette.error.main } }}
                      >
                        <DeleteOutlineIcon sx={{ fontSize: 17 }} />
                      </IconButton>
                    </Tooltip>
                  </Box>
                );
              })
            )}
          </Box>
        )}
      </Box>

      <ConfirmationDialog
        open={pendingDiscard != null}
        destructive
        title={t("receivingConfig.discardTitle")}
        message={editing ? t("receivingConfig.discardMessage", { name: editing.name }) : ""}
        confirmText={t("receivingConfig.discardConfirm")}
        cancelText={t("receivingConfig.keepEditing")}
        onCancel={() => setPendingDiscard(null)}
        onConfirm={confirmDiscard}
        onClosed={() => {
          afterDiscardRef.current?.();
          afterDiscardRef.current = null;
        }}
      />

      <ConfirmationDialog
        open={pendingDelete != null}
        destructive
        loading={deleting}
        message={
          pendingDelete
            ? t("receivingConfig.deleteConfirm", { name: pendingDelete.name, title, note: deleteNote })
            : ""
        }
        onCancel={() => {
          if (!deleting) setPendingDelete(null);
        }}
        onClosed={() => {
          if (!deletedRef.current) return;
          deletedRef.current = false;
          (addInputRef.current ?? editInputRef.current)?.focus();
        }}
        onConfirm={() => void confirmDelete()}
      />

      <AuditHistoryDialog
        open={historyFor != null}
        onClose={() => setHistoryFor(null)}
        entityName={entityName}
        entityId={historyFor?.id ?? null}
        recordName={historyFor?.name}
      />
    </Paper>
  );
}

export function ReceivingConfigurationPage() {
  const { t } = useTranslation("masterData");
  const [samplerDraft, setSamplerDraft] = useState(false);
  const [causeDraft, setCauseDraft] = useState(false);
  const [stageDraft, setStageDraft] = useState(false);
  return (
    <LabPage
      title={t("receivingConfig.title")}
      subtitle={t("receivingConfig.subtitle")}
    >
      <DraftGuard dirty={samplerDraft || causeDraft || stageDraft} />
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: { xs: "1fr", md: "repeat(2, 1fr)", lg: "repeat(3, 1fr)" },
          gap: 2.5,
          alignItems: "start"
        }}
      >
        <NameListCard
          title={t("receivingConfig.samplers.title")}
          usedFor={t("receivingConfig.samplers.usedFor")}
          deleteNote={t("receivingConfig.samplers.deleteNote")}
          inputLabel={t("receivingConfig.samplers.inputLabel")}
          addPlaceholder={t("receivingConfig.samplers.addPlaceholder")}
          entityName="Sampler"
          load={masterDataOptions.getSamplers}
          create={masterDataOptions.createSampler}
          update={masterDataOptions.updateSampler}
          remove={masterDataOptions.deleteSampler}
          onDraftChange={setSamplerDraft}
        />

        <NameListCard
          title={t("receivingConfig.causesOfTesting.title")}
          usedFor={t("receivingConfig.causesOfTesting.usedFor")}
          deleteNote={t("receivingConfig.causesOfTesting.deleteNote")}
          inputLabel={t("receivingConfig.causesOfTesting.inputLabel")}
          addPlaceholder={t("receivingConfig.causesOfTesting.addPlaceholder")}
          entityName="CauseOfTesting"
          load={masterDataOptions.getCausesOfTesting}
          create={masterDataOptions.createCauseOfTesting}
          update={masterDataOptions.updateCauseOfTesting}
          remove={masterDataOptions.deleteCauseOfTesting}
          onDraftChange={setCauseDraft}
        />

        <ProductionStagesCard onDraftChange={setStageDraft} />
      </Box>
    </LabPage>
  );
}
