import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  IconButton,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
  useMediaQuery,
  useTheme
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import DeleteIcon from "@mui/icons-material/Delete";
import EditIcon from "@mui/icons-material/Edit";
import axios from "axios";
import { useTranslation } from "react-i18next";
import { ConfirmationDialog } from "../../../../components/ConfirmationDialog";
import { useChangeControlGate } from "../../../../hooks/useChangeControlGate";
import { useDiscardGuard } from "../../../../hooks/useDiscardGuard";
import {
  masterDataOptions,
  type ProductionStageRole,
  type TestDefinitionStageReplicateDto
} from "../../../../services/masterDataOptions";
import { tableHeadSx } from "../../../../theme";
import { mergeReloadedFields } from "../../conflictMerge";
import { StageReplicateDialog } from "./StageReplicateDialog";
import { ALL_STAGE_ROLES } from "./testMasterConstants";

// sectionId is the laboratory of the test; it is what the change-control gate (CONF-227) checks and lists change controls for.
export function TestStageReplicatesSection({
  testDefinitionId,
  sectionId,
  canManage = true,
  onDirtyChange
}: {
  testDefinitionId: number;
  sectionId?: number | null;
  canManage?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { t } = useTranslation("masterData");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const gate = useChangeControlGate({ sectionId: sectionId ?? null, recordKey: `test-${testDefinitionId}` });

  const [replicates, setReplicates] = useState<TestDefinitionStageReplicateDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingReplicate, setEditingReplicate] = useState<TestDefinitionStageReplicateDto | null>(null);
  const [pendingDelete, setPendingDelete] = useState<TestDefinitionStageReplicateDto | null>(null);
  const [role, setRole] = useState<ProductionStageRole | "">("");
  const [sampleReplicates, setSampleReplicates] = useState("");
  const [initialRole, setInitialRole] = useState<ProductionStageRole | "">("");
  const [initialSampleReplicates, setInitialSampleReplicates] = useState("");
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [deletedByOther, setDeletedByOther] = useState(false);
  const [reloadedNote, setReloadedNote] = useState(false);
  const [fieldConflict, setFieldConflict] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const activeIdRef = useRef(testDefinitionId);
  activeIdRef.current = testDefinitionId;
  const triggerRef = useRef<HTMLElement | null>(null);
  const deleteTriggerRef = useRef<HTMLElement | null>(null);
  const addButtonRef = useRef<HTMLButtonElement | null>(null);
  const sampleRepRef = useRef("");
  sampleRepRef.current = sampleReplicates;
  const initialSampleRepRef = useRef("");
  initialSampleRepRef.current = initialSampleReplicates;

  const isDirty = dialogOpen && (role !== initialRole || sampleReplicates !== initialSampleReplicates);
  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const restoreFocus = (el: HTMLElement | null) => {
    window.setTimeout(() => {
      if (el && document.contains(el)) el.focus();
      else addButtonRef.current?.focus();
    }, 0);
  };

  const closeDialogNow = () => {
    setDialogOpen(false);
    setConflict(false);
    setReloading(false);
    setDeletedByOther(false);
    setReloadedNote(false);
    setFieldConflict(null);
    const target = triggerRef.current;
    triggerRef.current = null;
    restoreFocus(target);
  };

  const busy = saving || reloading;
  const guard = useDiscardGuard(isDirty && !busy, closeDialogNow);

  const loadReplicates = useCallback(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = testDefinitionId;
    setLoading(true);
    setError(null);
    masterDataOptions
      .getTestDefinitionStageReplicates(reqId)
      .then((rows) => {
        if (controller.signal.aborted || activeIdRef.current !== reqId) return;
        setReplicates(rows);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted || axios.isCancel(e) || activeIdRef.current !== reqId) return;
        const errObj = e as { response?: { data?: { message?: string } }; message?: string };
        setError(errObj.response?.data?.message ?? errObj.message ?? t("testMaster.stageReplicates.errors.loadFailed"));
      })
      .finally(() => {
        if (!controller.signal.aborted && activeIdRef.current === reqId) setLoading(false);
      });
  }, [testDefinitionId, t]);

  useEffect(() => {
    loadReplicates();
    return () => abortRef.current?.abort();
  }, [loadReplicates]);

  const configuredRoles = new Set(replicates.map((r) => r.role));
  const availableRoles = ALL_STAGE_ROLES.filter((r) => !configuredRoles.has(r));

  const openAdd = (trigger: HTMLElement | null) => {
    triggerRef.current = trigger;
    const nextRole = availableRoles[0] ?? "";
    setEditingReplicate(null);
    setRole(nextRole);
    setSampleReplicates("");
    setInitialRole(nextRole);
    setInitialSampleReplicates("");
    setDialogError(null);
    setConflict(false);
    setDeletedByOther(false);
    setReloadedNote(false);
    setFieldConflict(null);
    setDialogOpen(true);
  };

  const openEdit = (r: TestDefinitionStageReplicateDto, trigger: HTMLElement | null) => {
    triggerRef.current = trigger;
    const repText = String(r.sampleReplicates);
    setEditingReplicate(r);
    setRole(r.role);
    setSampleReplicates(repText);
    setInitialRole(r.role);
    setInitialSampleReplicates(repText);
    setDialogError(null);
    setConflict(false);
    setDeletedByOther(false);
    setReloadedNote(false);
    setFieldConflict(null);
    setDialogOpen(true);
  };

  const handleReloadLatest = async () => {
    if (!editingReplicate || reloading) return;
    setReloading(true);
    setDialogError(null);
    try {
      const list = await masterDataOptions.getTestDefinitionStageReplicates(testDefinitionId);
      const fresh = list.find((r) => r.id === editingReplicate.id);
      if (!fresh) {
        setConflict(false);
        setDeletedByOther(true);
        return;
      }
      setReplicates(list);
      setEditingReplicate(fresh);
      const freshStr = String(fresh.sampleReplicates);
      const { merged, conflicts } = mergeReloadedFields(
        { sampleReplicates: sampleRepRef.current },
        { sampleReplicates: initialSampleRepRef.current },
        { sampleReplicates: freshStr },
        ["sampleReplicates"]
      );
      setSampleReplicates(merged.sampleReplicates);
      setInitialSampleReplicates(freshStr);
      setFieldConflict(
        conflicts.length > 0
          ? t("testMasterSteps.stageReplicateSavedByOther", { value: freshStr })
          : null
      );
      setConflict(false);
      setReloadedNote(true);
    } catch {
      setDialogError(t("testMasterSteps.stageReplicateReloadFailed"));
    } finally {
      setReloading(false);
    }
  };

  const handleSave = async () => {
    if (busy || conflict || deletedByOther) return;
    if (!editingReplicate && !role) {
      setDialogError(t("testMaster.stageReplicates.errors.roleRequired"));
      return;
    }

    const smpStr = sampleReplicates.trim();
    if (!smpStr) {
      setDialogError(t("testMaster.stageReplicates.errors.replicatesRequired"));
      return;
    }
    const smp = Number(smpStr);
    if (!Number.isInteger(smp) || smp < 1) {
      setDialogError(t("testMaster.stageReplicates.errors.replicatesInteger"));
      return;
    }

    setSaving(true);
    setDialogError(null);
    setReloadedNote(false);
    setFieldConflict(null);
    try {
      if (editingReplicate) {
        const replicate = editingReplicate;
        await gate.run((cc) =>
          cc
            ? masterDataOptions.updateTestDefinitionStageReplicate(testDefinitionId, replicate.id, { sampleReplicates: smp }, replicate.version, cc)
            : masterDataOptions.updateTestDefinitionStageReplicate(testDefinitionId, replicate.id, { sampleReplicates: smp }, replicate.version)
        );
      } else {
        const created = { role: role as ProductionStageRole, sampleReplicates: smp };
        await gate.run((cc) =>
          cc
            ? masterDataOptions.createTestDefinitionStageReplicate(testDefinitionId, created, cc)
            : masterDataOptions.createTestDefinitionStageReplicate(testDefinitionId, created)
        );
      }
      closeDialogNow();
      loadReplicates();
    } catch (e: unknown) {
      const status = (e as { response?: { status?: number } })?.response?.status;
      if (editingReplicate && status === 409) {
        setConflict(true);
      } else {
        const errObj = e as { response?: { data?: { message?: string } }; message?: string };
        setDialogError(errObj.response?.data?.message ?? errObj.message ?? t("testMaster.stageReplicates.errors.saveFailed"));
      }
    } finally {
      setSaving(false);
    }
  };

  const cancelDelete = () => {
    setPendingDelete(null);
    const target = deleteTriggerRef.current;
    deleteTriggerRef.current = null;
    restoreFocus(target);
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    const target = pendingDelete;
    setPendingDelete(null);
    setError(null);
    try {
      await gate.run((cc) =>
        cc
          ? masterDataOptions.deleteTestDefinitionStageReplicate(testDefinitionId, target.id, cc)
          : masterDataOptions.deleteTestDefinitionStageReplicate(testDefinitionId, target.id)
      );
      loadReplicates();
    } catch (e: unknown) {
      const errObj = e as { response?: { data?: { message?: string } }; message?: string };
      setError(errObj.response?.data?.message ?? errObj.message ?? t("testMaster.stageReplicates.errors.deleteFailed"));
    } finally {
      const el = deleteTriggerRef.current;
      deleteTriggerRef.current = null;
      restoreFocus(el);
    }
  };

  return (
    <Box sx={{ p: 2, bgcolor: "action.hover", borderRadius: 1, border: "1px solid", borderColor: "divider" }}>
      <Stack sx={{ flexDirection: { xs: "column", sm: "row" }, alignItems: { xs: "stretch", sm: "center" }, justifyContent: "space-between", gap: 1, mb: 1 }}>
        <Typography sx={{ fontWeight: 700, fontSize: 13 }}>
          {t("testMaster.stageReplicates.heading", { count: replicates.length })}
        </Typography>
        {canManage && (
          <Button
            ref={addButtonRef}
            size="small"
            variant="outlined"
            startIcon={<AddIcon />}
            onClick={(e) => openAdd(e.currentTarget)}
            disabled={availableRoles.length === 0 || loading}
            sx={{ minHeight: { xs: 44, sm: undefined } }}
          >
            {t("testMaster.stageReplicates.addButton")}
          </Button>
        )}
      </Stack>

      {error && <Alert severity="error" sx={{ mb: 1.5 }}>{error}</Alert>}

      {isPhone ? (
        replicates.length === 0 && !loading ? (
          <Typography variant="body2" color="text.secondary" sx={{ py: 1.5 }}>
            {t("testMaster.stageReplicates.empty")}
          </Typography>
        ) : (
          <Stack spacing={1.25}>
            {replicates.map((r) => (
              <Paper key={r.id} variant="outlined" sx={{ p: 1.5 }}>
                <Stack spacing={1}>
                  <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1 }}>
                    <Chip size="small" label={r.role} variant="outlined" sx={{ fontWeight: 600 }} />
                    <Typography variant="body2" sx={{ fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                      {t("testMaster.stageReplicates.columns.sampleReplicates")}: {r.sampleReplicates}
                    </Typography>
                  </Box>
                  {canManage && (
                    <Stack direction="row" spacing={1}>
                      <Button
                        size="small"
                        variant="outlined"
                        startIcon={<EditIcon fontSize="small" />}
                        aria-label={`${t("testMaster.stageReplicates.editAria")}: ${r.role}`}
                        onClick={(e) => openEdit(r, e.currentTarget)}
                        sx={{ flex: 1, minHeight: 44, textTransform: "none" }}
                      >
                        {t("testMasterSteps.actions.edit")}
                      </Button>
                      <Button
                        size="small"
                        variant="outlined"
                        color="error"
                        startIcon={<DeleteIcon fontSize="small" />}
                        aria-label={`${t("testMaster.stageReplicates.deleteAria")}: ${r.role}`}
                        onClick={(e) => {
                          deleteTriggerRef.current = e.currentTarget;
                          setPendingDelete(r);
                        }}
                        sx={{ flex: 1, minHeight: 44, textTransform: "none" }}
                      >
                        {t("testMasterSteps.actions.delete")}
                      </Button>
                    </Stack>
                  )}
                </Stack>
              </Paper>
            ))}
          </Stack>
        )
      ) : (
        <TableContainer>
          <Table size="small" sx={{ bgcolor: "background.paper", borderRadius: 1 }}>
            <TableHead>
              <TableRow sx={tableHeadSx}>
                <TableCell>{t("testMaster.stageReplicates.columns.stageRole")}</TableCell>
                <TableCell>{t("testMaster.stageReplicates.columns.sampleReplicates")}</TableCell>
                {canManage && <TableCell align="right">{t("testMaster.stageReplicates.columns.actions")}</TableCell>}
              </TableRow>
            </TableHead>
            <TableBody>
              {replicates.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <Chip size="small" label={r.role} variant="outlined" sx={{ fontWeight: 600 }} />
                  </TableCell>
                  <TableCell sx={{ fontVariantNumeric: "tabular-nums" }}>{r.sampleReplicates}</TableCell>
                  {canManage && (
                    <TableCell align="right">
                      <IconButton
                        aria-label={`${t("testMaster.stageReplicates.editAria")}: ${r.role}`}
                        size="small"
                        onClick={(e) => openEdit(r, e.currentTarget)}
                        title={t("testMaster.stageReplicates.editTitle")}
                      >
                        <EditIcon fontSize="small" />
                      </IconButton>
                      <IconButton
                        aria-label={`${t("testMaster.stageReplicates.deleteAria")}: ${r.role}`}
                        size="small"
                        color="error"
                        onClick={(e) => {
                          deleteTriggerRef.current = e.currentTarget;
                          setPendingDelete(r);
                        }}
                        title={t("testMaster.stageReplicates.deleteTitle")}
                      >
                        <DeleteIcon fontSize="small" />
                      </IconButton>
                    </TableCell>
                  )}
                </TableRow>
              ))}
              {replicates.length === 0 && !loading && (
                <TableRow>
                  <TableCell colSpan={canManage ? 3 : 2} align="center" sx={{ py: 2, color: "text.secondary" }}>
                    {t("testMaster.stageReplicates.empty")}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      <Typography variant="caption" sx={{ color: "text.secondary", display: "block", mt: 1 }}>
        {t("testMaster.stageReplicates.footnote")}
      </Typography>

      <StageReplicateDialog
        open={dialogOpen}
        editingReplicate={editingReplicate}
        availableRoles={availableRoles}
        role={role}
        sampleReplicates={sampleReplicates}
        saving={saving}
        reloading={reloading}
        conflict={conflict}
        deletedByOther={deletedByOther}
        reloadedNote={reloadedNote}
        fieldConflict={fieldConflict}
        dialogError={dialogError}
        onRoleChange={(nextRole) => setRole(nextRole)}
        onSampleReplicatesChange={setSampleReplicates}
        onRequestClose={guard.requestClose}
        onSave={() => void handleSave()}
        onReloadLatest={() => void handleReloadLatest()}
      />

      {guard.confirmation}

      <ConfirmationDialog
        open={pendingDelete != null}
        title={t("testMaster.stageReplicates.deleteDialog.title")}
        message={
          pendingDelete
            ? t("testMaster.stageReplicates.deleteDialog.message", { role: pendingDelete.role })
            : ""
        }
        confirmText={t("testMaster.stageReplicates.deleteDialog.confirm")}
        destructive
        onConfirm={() => void confirmDelete()}
        onCancel={cancelDelete}
      />
      {gate.prompt}
    </Box>
  );
}
