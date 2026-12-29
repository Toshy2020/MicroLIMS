import { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import {
  Alert,
  Box,
  Button,
  Chip,
  Collapse,
  FormControl,
  FormHelperText,
  IconButton,
  InputLabel,
  MenuItem,
  Paper,
  Select,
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
import { ConfirmationDialog } from "../../../components/ConfirmationDialog";
import { AuditHistoryDialog } from "../../../components/AuditHistoryDialog";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { useOptionalAuth } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { useTranslation } from "../../../i18n";
import { getErrorMessage } from "../../../utils/errorMessage";
import { mergeReloadedFields } from "../conflictMerge";
import {
  masterDataOptions,
  type ProductionStageOption,
  type ProductionStageRole
} from "../../../services/masterDataOptions";

const PRODUCTION_STAGE_ROLES: ProductionStageRole[] = [
  "Bulk",
  "InProcess",
  "Finished",
  "Stability",
  "Other"
];

// 44 px targets on the phone, compact on the desk.
const ROW_BUTTON_SX = { minWidth: { xs: 44, sm: 32 }, minHeight: { xs: 44, sm: 32 } } as const;

export function ProductionStagesCard({ onDraftChange }: { onDraftChange: (dirty: boolean) => void }) {
  const { t } = useTranslation("masterData");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const auth = useOptionalAuth();
  const canSeeHistory = auth?.permissions.includes(PERMISSIONS.AUDIT_VIEW) ?? false;

  const [list, setList] = useState<ProductionStageOption[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [addName, setAddName] = useState("");
  const [addRole, setAddRole] = useState<ProductionStageRole | "">("Other");

  const [editing, setEditing] = useState<ProductionStageOption | null>(null);
  const [editName, setEditName] = useState("");
  const [editRole, setEditRole] = useState<ProductionStageRole>("Other");
  const [editConflict, setEditConflict] = useState(false);
  const [savedByOther, setSavedByOther] = useState<{ name?: string; role?: string }>({});
  // Asked before unsaved typing is dropped; "next" is the row whose Rename was pressed, if any.
  const [pendingDiscard, setPendingDiscard] = useState<{ next: ProductionStageOption | null } | null>(null);

  const [pendingDelete, setPendingDelete] = useState<ProductionStageOption | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [historyFor, setHistoryFor] = useState<ProductionStageOption | null>(null);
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
    return masterDataOptions
      .getProductionStages(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return null;
        setList(data);
        return data;
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || axios.isCancel(err)) return null;
        setLoadError(getErrorMessage(err, t("receivingConfig.productionStages.loadError")));
        return null;
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
  }, [t]);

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

  const isEditDirty =
    editing !== null && (editName.trim() !== editing.name || editRole !== editing.role);

  const focusRenameButton = (id: number) => {
    requestAnimationFrame(() => renameButtonsRef.current.get(id)?.focus());
  };

  // The router supports one "leave this page?" guard at a time, so the page owns it for all its cards.
  const hasDraft = isEditDirty || addName.trim() !== "";
  useEffect(() => onDraftChange(hasDraft), [hasDraft, onDraftChange]);

  const startEdit = (o: ProductionStageOption) => {
    setEditing(o);
    setEditName(o.name);
    setEditRole(o.role);
    setEditConflict(false);
    setSavedByOther({});
    setMessage(null);
    requestAnimationFrame(() => editInputRef.current?.focus());
  };

  const cancelEdit = () => {
    setEditing(null);
    setEditName("");
    setEditRole("Other");
    setEditConflict(false);
    setSavedByOther({});
  };

  const requestEdit = (o: ProductionStageOption) => {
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
    if (!trimmed || !addRole || saving) return;
    setSaving(true);
    setMessage(null);
    try {
      await masterDataOptions.createProductionStage({ name: trimmed, role: addRole });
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
      await masterDataOptions.updateProductionStage(
        editing.id,
        { name: trimmed, role: editRole },
        editing.version
      );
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
      { name: editName.trim(), role: editRole },
      { name: editing.name, role: editing.role },
      { name: fresh.name, role: fresh.role }
    );
    const notes: { name?: string; role?: string } = {};
    for (const c of conflicts) {
      const value =
        c.field === "role" ? t(`receivingConfig.productionStages.roles.${c.savedValue}`) : c.savedValue;
      notes[c.field] = t("receivingConfig.savedByOther", { value });
    }
    setEditing(fresh);
    setEditName(merged.name);
    setEditRole(merged.role);
    setSavedByOther(notes);
    setEditConflict(false);
  };

  const confirmDelete = async () => {
    if (!pendingDelete || deleting) return;
    const target = pendingDelete;
    setDeleting(true);
    setMessage(null);
    try {
      await masterDataOptions.deleteProductionStage(target.id);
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
      {/* Card header */}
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
          {t("receivingConfig.productionStages.title")}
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
          {t("receivingConfig.productionStages.usedFor")}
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
              label={t("receivingConfig.productionStages.inputLabel")}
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
            <FormControl size="small" fullWidth>
              <InputLabel id="stage-edit-role-label">{t("receivingConfig.productionStages.roleLabel")}</InputLabel>
              <Select<ProductionStageRole>
                labelId="stage-edit-role-label"
                label={t("receivingConfig.productionStages.roleLabel")}
                value={editRole}
                disabled={saving}
                onChange={(e) => setEditRole(e.target.value as ProductionStageRole)}
              >
                {PRODUCTION_STAGE_ROLES.map((r) => (
                  <MenuItem key={r} value={r}>
                    {t(`receivingConfig.productionStages.roles.${r}`)}
                  </MenuItem>
                ))}
              </Select>
              {savedByOther.role && <FormHelperText>{savedByOther.role}</FormHelperText>}
            </FormControl>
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
          <Stack spacing={1}>
            <Box sx={{ display: "flex", gap: 1, alignItems: "flex-start", flexWrap: "wrap" }}>
              <TextField
                size="small"
                sx={{ flex: "1 1 130px", minWidth: 120 }}
                label={t("receivingConfig.productionStages.inputLabel")}
                placeholder={t("receivingConfig.productionStages.placeholder")}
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
              <FormControl size="small" sx={{ width: 120, flexShrink: 0 }}>
                <InputLabel id="stage-add-role-label">{t("receivingConfig.productionStages.roleLabel")}</InputLabel>
                <Select<ProductionStageRole | "">
                  labelId="stage-add-role-label"
                  label={t("receivingConfig.productionStages.roleLabel")}
                  value={addRole}
                  onChange={(e) => setAddRole(e.target.value as ProductionStageRole)}
                >
                  {PRODUCTION_STAGE_ROLES.map((r) => (
                    <MenuItem key={r} value={r}>
                      {t(`receivingConfig.productionStages.roles.${r}`)}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
              <Button
                size="small"
                variant="outlined"
                startIcon={<AddIcon />}
                onClick={() => void handleAdd()}
                disabled={!addName.trim() || !addRole || saving}
                sx={{ mt: 0.25, whiteSpace: "nowrap", minHeight: { xs: 44, sm: 36 } }}
              >
                {t("receivingConfig.add")}
              </Button>
            </Box>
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
                      py: 0.75,
                      minHeight: isPhone ? 48 : 44,
                      borderTop: idx === 0 ? "none" : "1px solid",
                      borderColor: "divider",
                      borderLeft: isEditing ? `3px solid ${theme.palette.primary.main}` : "none",
                      bgcolor: isEditing ? theme.custom.status.purple.bg : "transparent"
                    }}
                  >
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontSize: 13, fontWeight: isEditing ? 700 : 600, wordBreak: "break-word" }}>
                        {o.name}
                      </Typography>
                      <Stack direction="row" spacing={0.75} sx={{ alignItems: "center", mt: 0.25 }}>
                        <Chip
                          size="small"
                          label={t(`receivingConfig.productionStages.roles.${o.role}`, { defaultValue: o.role })}
                          variant="outlined"
                          sx={{ height: 20, fontSize: 11 }}
                        />
                        {isEditing && (
                          <Typography variant="caption" sx={{ color: theme.palette.primary.main, fontWeight: 700 }}>
                            {t("receivingConfig.editingBadge")}
                          </Typography>
                        )}
                      </Stack>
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
            ? t("receivingConfig.productionStages.deleteConfirm", { name: pendingDelete.name })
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
        entityName="ProductionStage"
        entityId={historyFor?.id ?? null}
        recordName={historyFor?.name}
      />
    </Paper>
  );
}
