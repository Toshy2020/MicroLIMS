import { useState, useEffect, useRef } from "react";
import {
  Box,
  Typography,
  TextField,
  MenuItem,
  CircularProgress,
  Autocomplete
} from "@mui/material";
import { documentControlService } from "../services/documentControlService";
import { apiClient } from "../../../services/apiClient";
import type { AssignmentRole, CreateAssignmentRequest } from "../types/documentControlTypes";
import { Trans } from "react-i18next";
import { useTranslation } from "../../../i18n";
import { formError, toActionError, type DocumentActionError } from "../documentActionError";
import { DocumentFormDialog } from "./DocumentFormDialog";

interface AssignmentDialogProps {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
  onReload?: () => void;
  documentMasterId: number;
  companyDocumentCode: string;
}

interface UserDirectoryOption {
  id: number;
  fullName: string;
  username: string;
  jobTitle?: string | null;
  roleName?: string;
  isActive?: boolean;
}

interface FallbackUserOption extends UserDirectoryOption {
  role?: { name?: string };
}

export function AssignmentDialog({
  open,
  onClose,
  onSuccess,
  onReload,
  documentMasterId,
  companyDocumentCode
}: AssignmentDialogProps) {
  const { t } = useTranslation("documentControl");
  const [selectedUser, setSelectedUser] = useState<UserDirectoryOption | null>(null);
  const [assignmentRole, setAssignmentRole] = useState<AssignmentRole>("Author");
  const [users, setUsers] = useState<UserDirectoryOption[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<DocumentActionError | null>(null);

  useEffect(() => {
    if (open) {
      setSelectedUser(null);
      setFailure(null);
    }
  }, [open]);

  // Only users whose role holds the code the assigned function needs are offered (the server enforces the same rule).
  const requiredPermission =
    assignmentRole === "Author" ? "Documents.DraftEdit"
    : assignmentRole === "TechnicalReviewer" ? "Documents.Review"
    : assignmentRole === "Approver" ? "Documents.Approve"
    : undefined;

  useEffect(() => {
    if (open) {
      setSelectedUser(null);
      fetchUsers();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, requiredPermission]);

  const usersRef = useRef(0);
  const fetchUsers = async () => {
    // The people offered must be those for the role chosen last.
    const load = ++usersRef.current;
    const show = (list: UserDirectoryOption[]) => {
      if (load === usersRef.current) setUsers(list);
    };
    setUsers([]);
    setLoadingUsers(true);
    try {
      const res = await apiClient.get("/users/directory", requiredPermission ? { params: { permission: requiredPermission } } : undefined);
      const list: UserDirectoryOption[] = res.data?.data || res.data || [];
      show(list.filter((u) => u.isActive !== false));
    } catch {
      try {
        const fallbackRes = await apiClient.get("/users");
        const fallbackList: FallbackUserOption[] = fallbackRes.data?.data || fallbackRes.data || [];
        show(
          fallbackList.filter((u) => u.isActive !== false).map((u) => ({
            id: u.id,
            fullName: u.fullName,
            username: u.username,
            jobTitle: u.jobTitle,
            roleName: u.role?.name || u.roleName,
            isActive: u.isActive
          }))
        );
      } catch {
        if (load === usersRef.current) setFailure(formError(t("assignmentDialog.loadError")));
      }
    } finally {
      if (load === usersRef.current) setLoadingUsers(false);
    }
  };

  const handleSave = async () => {
    if (!selectedUser || !selectedUser.id || selectedUser.id <= 0) {
      setFailure(formError(t("assignmentDialog.selectPersonnelError")));
      return;
    }

    setLoading(true);
    setFailure(null);

    const req: CreateAssignmentRequest = {
      userId: selectedUser.id,
      assignmentRole
    };

    try {
      await documentControlService.addAssignment(documentMasterId, req);
      setSelectedUser(null);
      onSuccess();
      onClose();
    } catch (err: unknown) {
      setFailure(toActionError(err, t("assignmentDialog.addError")));
    } finally {
      setLoading(false);
    }
  };

  return (
    <DocumentFormDialog
      open={open}
      title={t("assignmentDialog.title")}
      subtitle={companyDocumentCode}
      onClose={onClose}
      onSubmit={handleSave}
      submitLabel={loading ? t("assignmentDialog.assigning") : t("assignmentDialog.submit")}
      submitting={loading}
      submitDisabled={!selectedUser}
      dirty={selectedUser !== null}
      failure={failure}
      onReload={onReload}
    >
        <TextField
          select
          label={t("assignmentDialog.roleLabel")}
          value={assignmentRole}
          onChange={(e) => setAssignmentRole(e.target.value as AssignmentRole)}
          disabled={loading}
          fullWidth
        >
          <MenuItem value="Author">{t("assignmentDialog.roles.Author")}</MenuItem>
          <MenuItem value="TechnicalReviewer">{t("assignmentDialog.roles.TechnicalReviewer")}</MenuItem>
          <MenuItem value="Approver">{t("assignmentDialog.roles.Approver")}</MenuItem>
          <MenuItem value="Owner">{t("assignmentDialog.roles.Owner")}</MenuItem>
        </TextField>

        <Autocomplete
          options={users}
          loading={loadingUsers}
          getOptionLabel={(option) =>
            `${option.fullName} (${option.username})${option.jobTitle ? ` - ${option.jobTitle}` : ""}`
          }
          isOptionEqualToValue={(option, val) => option.id === val.id}
          value={selectedUser}
          onChange={(_, newVal) => setSelectedUser(newVal)}
          disabled={loading || loadingUsers}
          renderInput={(params) => (
            <TextField
              {...params}
              label={t("assignmentDialog.selectPersonnelLabel")}
              placeholder={t("assignmentDialog.searchPlaceholder")}
              fullWidth
              slotProps={{
                ...params.slotProps,

                input: {
                  ...params.slotProps.input,
                  endAdornment: (
                    <>
                      {loadingUsers ? <CircularProgress color="inherit" size={20} /> : null}
                      {params.slotProps.input.endAdornment}
                    </>
                  )
                }
              }}
            />
          )}
          renderOption={(props, option) => (
            <Box component="li" {...props} key={option.id} sx={{ display: "flex", flexDirection: "column", py: 1 }}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {option.fullName}{" "}
                <Typography component="span" variant="caption" sx={{
                  color: "text.secondary"
                }}>
                  ({option.username})
                </Typography>
              </Typography>
              <Typography variant="caption" sx={{
                color: "text.secondary"
              }}>
                {option.jobTitle || t("assignmentDialog.personnelFallback")} &bull; {option.roleName || t("assignmentDialog.staffFallback")}
              </Typography>
            </Box>
          )}
        />

        {selectedUser && (
          <Box sx={{ p: 1.5, bgcolor: "action.hover", borderRadius: 1 }}>
            <Typography
              variant="caption"
              sx={{
                color: "text.secondary",
                display: "block"
              }}>
              <Trans
                i18nKey="assignmentDialog.selectedLine"
                ns="documentControl"
                values={{ name: selectedUser.fullName, username: selectedUser.username }}
                components={{ strong: <strong /> }}
              />
            </Typography>
            <Typography variant="caption" sx={{
              color: "text.secondary"
            }}>
              {t("assignmentDialog.roleTitleLine", { jobTitle: selectedUser.jobTitle || t("common.na"), roleName: selectedUser.roleName || t("assignmentDialog.staffFallback") })}
            </Typography>
          </Box>
        )}
    </DocumentFormDialog>
  );
}
