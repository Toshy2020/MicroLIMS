import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import {
  Paper, TextField, Button, Stack, Typography, Alert, Box,
  List, ListItem, ListItemText
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import DeleteIcon from "@mui/icons-material/Delete";
import { PageHeader } from "../../components/PageHeader";
import { DraftGuard } from "../../components/DraftGuard";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { SectionTitle } from "../../components/SectionTitle";
import { FloatingDialog } from "../../components/FloatingDialog";
import { useSignatureMeaning } from "../../hooks/useSignatureMeaning";
import { SignatureDialog } from "../../components/SignatureDialog";
import { RoleService, RoleDetail, PermissionRecord, SodRules } from "./services/RoleService";
import { UserService, UserRecord } from "../users/services/UserService";
import { useLoadFailures } from "../../hooks/useLoadFailures";
import { PermissionMatrix } from "./components/PermissionMatrix";
import { LoadErrorAlert, LoadFailuresAlert } from "../../components/LoadErrorAlert";
import { LoadingSpinner } from "../../components/LoadingSpinner";
import { useAuth } from "../../contexts/AuthContext";
import { PERMISSIONS } from "../../routes/routes";
import { MetaBadge, StatusBadge } from "../../components/StatusBadge";
import { useBreadcrumb } from "../../components/breadcrumbContext";
import { Trans } from "react-i18next";
import { serverMessage } from "../../utils/errorMessage";
import { formatRoleName } from "../../utils/userDisplay";
import { useTranslation } from "../../i18n";

export function RoleDetailPage() {
  const { t } = useTranslation("roles");
  const { t: tc } = useTranslation("common");
  const { id } = useParams();
  const navigate = useNavigate();
  const roleId = Number(id);

  const [role, setRole] = useState<RoleDetail | null>(null);
  const [permissions, setPermissions] = useState<PermissionRecord[]>([]);
  // The member list is refused by the server without Users.Manage, so it is not asked for.
  const { permissions: heldPermissions } = useAuth();
  const canListUsers = Boolean(heldPermissions?.includes(PERMISSIONS.USERS_MANAGE));
  const [users, setUsers] = useState<UserRecord[] | null>(null);
  const [usersFailed, setUsersFailed] = useState(false);
  const usersRequest = useRef(0);
  const [sodRules, setSodRules] = useState<SodRules | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [checkedCodes, setCheckedCodes] = useState<Set<string>>(new Set());
  const roleRequest = useRef(0);
  const draftRef = useRef({ name: "", description: "", checkedCodes: new Set<string>() });
  draftRef.current = { name, description, checkedCodes };
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  useBreadcrumb(role?.name ?? (message && !message.ok ? t("detail.unavailable") : null));
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [reason, setReason] = useState("");
  const [deleteReason, setDeleteReason] = useState("");
  const [deletedName, setDeletedName] = useState<string | null>(null);
  // Permission edits and role deletion are electronically signed (password re-entry).
  const [signing, setSigning] = useState<"permissions" | "delete" | null>(null);
  const closeDeleteDialog = () => { setConfirmDelete(false); setDeleteReason(""); };
  const deleteGuard = useDiscardGuard(confirmDelete && signing === null && deleteReason !== "", closeDeleteDialog);
  const permissionsMeaning = useSignatureMeaning(signing === "permissions" ? "RolePermissionsChanged" : null);
  const deleteMeaning = useSignatureMeaning(signing === "delete" ? "RoleDeleted" : null);

  const { failed: failedLists, fail, reset: resetFailures } = useLoadFailures();

  const loadUsers = () => {
    if (!canListUsers) return;
    const request = ++usersRequest.current;
    setUsersFailed(false);
    UserService.getAll()
      .then((list) => { if (request === usersRequest.current) setUsers(list); })
      .catch(() => { if (request === usersRequest.current) { setUsers(null); setUsersFailed(true); } });
  };

  const sameCodes = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
    a.size === b.size && Array.from(a).every((c) => b.has(c));

  const load = (options?: { preserveEditsSince?: { name: string; description: string; checkedCodes: Set<string> } }) => {
    resetFailures();
    const request = ++roleRequest.current;
    const baseline = options?.preserveEditsSince;
    RoleService.getById(roleId).then((r) => {
      if (request !== roleRequest.current) return;
      setRole(r);
      const current = draftRef.current;
      if (!baseline || current.name === baseline.name) setName(r.name);
      if (!baseline || current.description === baseline.description) setDescription(r.description ?? "");
      if (!baseline || sameCodes(current.checkedCodes, baseline.checkedCodes)) setCheckedCodes(new Set(r.permissionCodes));
    }).catch(() => {
      if (request !== roleRequest.current) return;
      setMessage({ text: t("detail.loadError"), ok: false });
    });
    RoleService.getAllPermissions().then(setPermissions).catch(fail("the permission list"));
    loadUsers();
    RoleService.getSodRules().then(setSodRules).catch(fail("the segregation-of-duties rules"));
  };

  // Reloads when the role changes; load is redefined each render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [roleId]);

  const assignedUsers = useMemo(() => (users ?? []).filter((u) => u.roleId === roleId), [users, roleId]);
  // Unknown members are never reported as none.
  const usersUnavailable = !canListUsers || usersFailed;

  // Unsaved edits, compared against the role as last loaded - drives the
  // sticky action bar so Save/Discard stay in reach below a long matrix.
  const isDirty = useMemo(() => {
    if (!role) return false;
    if (name !== role.name || description !== (role.description ?? "")) return true;
    if (checkedCodes.size !== role.permissionCodes.length) return true;
    return role.permissionCodes.some((c) => !checkedCodes.has(c));
  }, [role, name, description, checkedCodes]);

  const handleDiscard = () => {
    if (!role) return;
    setName(role.name);
    setDescription(role.description ?? "");
    setCheckedCodes(new Set(role.permissionCodes));
    setMessage(null);
  };

  // Same rule as the create page and the server: a QA or R&D Manager role may not hold these.
  const isQaRole = role?.type === "Qa" || role?.type === "RdManager";
  const [qaForbiddenCodes, setQaForbiddenCodes] = useState<string[]>([]);
  useEffect(() => {
    if (!isQaRole) return;
    const controller = new AbortController();
    RoleService.getQaForbiddenCodes(controller.signal)
      .then((codes) => { if (!controller.signal.aborted) setQaForbiddenCodes(codes); })
      .catch(() => { if (!controller.signal.aborted) fail("the QA-restricted permissions")(); });
    return () => controller.abort();
  }, [isQaRole, fail]);
  // A code the role already holds stays ticked and enabled, so it is seen and can be removed.
  const qaForbiddenSet = useMemo(
    () => (isQaRole ? new Set(qaForbiddenCodes.filter((code) => !checkedCodes.has(code))) : undefined),
    [isQaRole, qaForbiddenCodes, checkedCodes]
  );

  const handleToggle = (code: string, checked: boolean) => {
    setCheckedCodes((prev) => {
      const next = new Set(prev);
      if (checked) next.add(code); else next.delete(code);
      return next;
    });
  };

  const permissionsChanged = useMemo(() => {
    if (!role) return false;
    if (checkedCodes.size !== role.permissionCodes.length) return true;
    return role.permissionCodes.some((c) => !checkedCodes.has(c));
  }, [role, checkedCodes]);

  const saveRename = async (): Promise<RoleDetail | undefined> => {
    if (!role) return undefined;
    if (name !== role.name || description !== (role.description ?? "")) {
      return await RoleService.update(role.id, name, description || null, reason.trim(), role.version);
    }
    return undefined;
  };

  const applySavedBaseline = (
    acceptedName: string,
    acceptedDescription: string,
    acceptedCodes: string[],
    updated?: RoleDetail
  ) => {
    setRole((prev) =>
      prev
        ? {
            ...prev,
            name: acceptedName,
            description: acceptedDescription || null,
            permissionCodes: acceptedCodes,
            version: updated?.version ?? prev.version
          }
        : prev
    );
    return {
      name: acceptedName,
      description: acceptedDescription,
      checkedCodes: new Set(acceptedCodes)
    };
  };

  const handleSave = async () => {
    if (!role) return;
    if (!name.trim()) {
      setMessage({ text: t("detail.nameRequired"), ok: false });
      return;
    }
    if (!reason.trim()) {
      setMessage({ text: t("detail.reasonRequired"), ok: false });
      return;
    }
    setMessage(null);
    // A permission edit is signed first; a rename alone needs only the reason.
    if (permissionsChanged) {
      setSigning("permissions");
      return;
    }
    const acceptedName = name;
    const acceptedDescription = description;
    const acceptedCodes = Array.from(checkedCodes);
    setSaving(true);
    try {
      const updated = await saveRename();
      const baseline = applySavedBaseline(acceptedName, acceptedDescription, acceptedCodes, updated);
      setMessage({ text: t("detail.saved"), ok: true });
      setReason("");
      load({ preserveEditsSince: baseline });
    } catch (err: unknown) {
      setMessage({ text: serverMessage(err) ?? t("detail.saveError"), ok: false });
    } finally {
      setSaving(false);
    }
  };

  // Errors are thrown back to the signature dialog, which shows them and stays open.
  const confirmPermissionsSignature = async (password: string) => {
    if (!role) return;
    const acceptedName = name;
    const acceptedDescription = description;
    const acceptedCodes = Array.from(checkedCodes);
    setSaving(true);
    try {
      const updatedPerms = await RoleService.updatePermissions(role.id, acceptedCodes, reason.trim(), password);
      const updatedRename = await saveRename();
      const baseline = applySavedBaseline(acceptedName, acceptedDescription, acceptedCodes, updatedRename ?? updatedPerms);
      setSigning(null);
      setMessage({ text: t("detail.saved"), ok: true });
      setReason("");
      load({ preserveEditsSince: baseline });
    } finally {
      setSaving(false);
    }
  };

  const confirmDeleteSignature = async (password: string) => {
    if (!role) return;
    setDeleting(true);
    try {
      await RoleService.remove(role.id, deleteReason.trim(), password);
      setSigning(null);
      setConfirmDelete(false);
      setDeleteReason("");
      setDeletedName(role.name);
    } catch (err: unknown) {
      setDeleting(false);
      const msg: string = serverMessage(err) ?? t("detail.deleteError");
      // Only a refused password stays in the signature dialog.
      if (/password|signature/i.test(msg)) throw err;
      setSigning(null);
      setConfirmDelete(false);
      setMessage({ text: msg, ok: false });
    }
  };

  useEffect(() => {
    if (deletedName !== null) {
      navigate("/roles", { state: { message: t("detail.deleted", { name: deletedName }) } });
    }
  }, [deletedName, navigate, t]);

  if (!role) {
    return (
      <>
        <PageHeader title={t("detail.title")} />
        {message && <LoadErrorAlert message={message.text} onRetry={() => { setMessage(null); load(); }} />}
      </>
    );
  }

  return (
    <>
      <Button startIcon={<ArrowBackIcon />} onClick={() => navigate("/roles")} sx={{ mb: 1 }}>
        {t("common.backToRoles")}
      </Button>
      <PageHeader title={role.name} subtitle={t("detail.subtitle")}>
        {!role.isSystemRole && (
          <Button
            startIcon={<DeleteIcon />}
            color="error"
            onClick={() => { setDeleteReason(""); setConfirmDelete(true); }}
            disabled={deleting}
            sx={{ flexShrink: 0 }}
          >
            {deleting ? t("detail.deleting") : t("detail.deleteRole")}
          </Button>
        )}
      </PageHeader>
      {message && <Alert severity={message.ok ? "success" : "error"} sx={{ mb: 2 }} onClose={() => setMessage(null)}>{message.text}</Alert>}
      <LoadFailuresAlert failed={failedLists} retryHint={t("common.retryHint")} sx={{ mb: 2 }} />

      <Paper sx={{ p: 2.5, mb: 3 }}>
        <Stack
          direction="row"
          spacing={1}
          sx={{
            alignItems: "center",
            mb: 2
          }}>
          {role.isSystemRole && <MetaBadge label={t("detail.systemRole")} locked />}
          <MetaBadge label={t("detail.baseType", { type: role.type })} />
        </Stack>
        <Stack spacing={2}>
          <TextField label={t("detail.name")} size="small" value={name} onChange={(e) => setName(e.target.value)} fullWidth />
          <TextField label={t("detail.description")} size="small" value={description} onChange={(e) => setDescription(e.target.value)} fullWidth multiline rows={2} />
        </Stack>
      </Paper>

      {role.sodConflicts && role.sodConflicts.length > 0 && (
        <Alert severity="warning" sx={{ mb: 3 }}>
          {t("detail.sodWarning", { conflicts: role.sodConflicts.join("; ") })}
        </Alert>
      )}

      {!role.isSystemRole && (
        <Alert severity="info" sx={{ mb: 3 }}>
          <Trans i18nKey="detail.customInfo" ns="roles" values={{ type: role.type }} components={{ type: <strong /> }} />
        </Alert>
      )}

      <SectionTitle>{t("detail.permissions")}</SectionTitle>
      <PermissionMatrix permissions={permissions} checkedCodes={checkedCodes} onToggle={handleToggle} sodRules={sodRules} qaForbiddenCodes={qaForbiddenSet} />

      <Box
        sx={{
          position: "sticky", bottom: 0, zIndex: 2, mt: 3, py: 1.25, px: 2,
          display: "flex", justifyContent: "flex-end", alignItems: "center", flexWrap: "wrap", gap: 1.5,
          bgcolor: "background.paper", borderTop: "1px solid", borderColor: "divider"
        }}
      >
        <Typography role="status" sx={{ fontSize: 13, color: "text.secondary", mr: "auto" }}>
          {isDirty ? t("detail.unsaved") : t("detail.noUnsaved")}
        </Typography>
        {isDirty && (
          <TextField label={t("common.reasonForChange")} size="small" value={reason} onChange={(e) => setReason(e.target.value)} required sx={{ minWidth: { xs: "100%", sm: 280 } }} />
        )}
        <Button variant="outlined" color="inherit" onClick={handleDiscard} disabled={!isDirty || saving}>
          {t("detail.discard")}
        </Button>
        <Button variant="contained" onClick={handleSave} disabled={!isDirty || saving || !reason.trim()}>
          {saving ? t("detail.saving") : t("detail.save")}
        </Button>
      </Box>

      <SectionTitle>{usersUnavailable || users === null ? t("detail.assignedUsers") : t("detail.assignedUsersCount", { count: assignedUsers.length })}</SectionTitle>
      <Paper>
        {!canListUsers ? (
          <Typography sx={{ fontSize: 13, color: "text.secondary", p: 2 }}>{t("detail.usersUnavailable")}</Typography>
        ) : usersFailed ? (
          <LoadErrorAlert message={t("detail.usersLoadFailed")} onRetry={loadUsers} />
        ) : users === null ? (
          <LoadingSpinner />
        ) : assignedUsers.length === 0 ? (
          <Typography sx={{ fontSize: 13, color: "text.secondary", p: 2 }}>{t("detail.noUsers")}</Typography>
        ) : (
          <List dense disablePadding>
            {assignedUsers.map((u, i) => (
              <ListItem key={u.id} divider={i < assignedUsers.length - 1}>
                <ListItemText
                  primary={u.fullName}
                  secondary={`@${u.username}${u.email ? ` · ${u.email}` : ""}`}
                />
                <StatusBadge status={u.isActive ? "Active" : "Inactive"} />
              </ListItem>
            ))}
          </List>
        )}
      </Paper>

      <FloatingDialog
        open={confirmDelete && signing === null}
        onClose={deleteGuard.requestClose}
        maxWidth="xs"
        title={t("detail.deleteTitle", { name: role.name })}
        actions={
          <>
            <Button onClick={deleteGuard.requestClose}>{tc("actions.cancel")}</Button>
            <Button
              variant="contained"
              color="error"
              disabled={!deleteReason.trim() || assignedUsers.length > 0}
              onClick={() => { if (assignedUsers.length === 0) setSigning("delete"); }}
            >
              {t("detail.continueToSign")}
            </Button>
          </>
        }
      >
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2">
            {t("detail.deleteConfirm", { name: role.name })}{assignedUsers.length > 0 ? t("detail.deleteAssigned", { count: assignedUsers.length }) : ""}
          </Typography>
          <TextField label={t("detail.deleteReasonLabel")} size="small" value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} required fullWidth multiline rows={2} placeholder={t("common.justificationPlaceholder")} />
        </Stack>
      </FloatingDialog>
      {deleteGuard.confirmation}

      <DraftGuard dirty={isDirty && deletedName === null} />

      <SignatureDialog
        open={signing === "permissions"}
        stepName={t("detail.savePermissionsStep")}
        confirmLabel={t("detail.savePermissionsConfirm")}
        meaningStatement={permissionsMeaning.text ?? ""}
        details={{
          facts: (() => {
            const loaded = new Set(role.permissionCodes);
            const added = Array.from(checkedCodes).filter((c) => !loaded.has(c)).sort();
            const removed = role.permissionCodes.filter((c) => !checkedCodes.has(c)).sort();
            const summarize = (codes: string[]) =>
              codes.length <= 5 ? codes.join("\n") : t("detail.permissionsCount", { count: codes.length });
            return [
              {
                label: t("detail.title"),
                value: name !== role.name ? `${role.name} → ${name}` : role.name
              },
              ...(description !== (role.description ?? "")
                ? [{
                    label: t("detail.description"),
                    value: `${role.description || t("detail.emptyValue")} → ${description || t("detail.emptyValue")}`
                  }]
                : []),
              ...(added.length > 0 ? [{ label: t("detail.permissionsAdded"), value: summarize(added) }] : []),
              ...(removed.length > 0 ? [{ label: t("detail.permissionsRemoved"), value: summarize(removed) }] : [])
            ];
          })(),
          ...(reason.trim() ? { reason: { label: t("common.reasonForChange"), value: reason.trim() } } : {})
        }}
        onCancel={() => setSigning(null)}
        onConfirm={confirmPermissionsSignature}
      />
      <SignatureDialog
        open={signing === "delete"}
        stepName={t("detail.deleteStepName")}
        confirmLabel={t("detail.deleteRoleConfirm")}
        confirmColor="error"
        meaningStatement={deleteMeaning.text ?? ""}
        details={{
          facts: [
            { label: t("detail.title"), value: role.name },
            { label: t("detail.baseTypeLabel"), value: formatRoleName(role.type, undefined, tc) },
            ...(users !== null && canListUsers && !usersFailed
              ? [{ label: t("detail.assignedUsers"), value: String(assignedUsers.length) }]
              : [])
          ],
          ...(deleteReason.trim() ? { reason: { label: t("detail.deleteReasonLabel"), value: deleteReason.trim() } } : {}),
          warning: assignedUsers.length > 0
            ? t("detail.deleteAssignedWarning", { count: assignedUsers.length })
            : t("detail.deleteWarning")
        }}
        onCancel={() => setSigning(null)}
        onConfirm={confirmDeleteSignature}
      />
    </>
  );
}
