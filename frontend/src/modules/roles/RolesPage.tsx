import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { Paper, TextField, Button, Typography, InputAdornment, Alert, IconButton, Tooltip, Box } from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import AddIcon from "@mui/icons-material/Add";
import { PageHeader } from "../../components/PageHeader";
import { RoleService, RoleRecord } from "./services/RoleService";
import { UserService, UserRecord } from "../users/services/UserService";
import { LoadErrorAlert } from "../../components/LoadErrorAlert";
import { RegisterTable, type RegisterColumn } from "../../components/lab";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import { MetaBadge, StatusBadge, ToneBadge } from "../../components/StatusBadge";
import { useOptionalAuth } from "../../contexts/AuthContext";
import { PERMISSIONS } from "../../routes/routes";
import { useTranslation } from "../../i18n";

export function RolesPage() {
  const { t } = useTranslation("roles");
  const navigate = useNavigate();
  const location = useLocation();
  // The user list is only for the member counts, and the server refuses it without Users.Manage.
  const canListUsers = Boolean(useOptionalAuth()?.permissions.includes(PERMISSIONS.USERS_MANAGE));
  // null until the list has arrived.
  const [roles, setRoles] = useState<RoleRecord[] | null>(null);
  const [users, setUsers] = useState<UserRecord[] | null>(null);
  const [rolesFailed, setRolesFailed] = useState(false);
  const [usersFailed, setUsersFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState<string | null>((location.state as { message?: string } | null)?.message ?? null);
  const rolesRequest = useRef(0);
  const usersRequest = useRef(0);

  const loadRoles = () => {
    const request = ++rolesRequest.current;
    setRolesFailed(false);
    RoleService.getAll()
      .then((list) => { if (request === rolesRequest.current) setRoles(list); })
      .catch(() => { if (request === rolesRequest.current) setRolesFailed(true); });
  };
  // Reused rather than adding a backend user-count endpoint - UsersPage
  // already fetches the same list for its own table.
  const loadUsers = () => {
    if (!canListUsers) return;
    const request = ++usersRequest.current;
    setUsersFailed(false);
    UserService.getAll()
      .then((list) => { if (request === usersRequest.current) setUsers(list); })
      .catch(() => { if (request === usersRequest.current) setUsersFailed(true); });
  };

  useEffect(() => {
    loadRoles();
    loadUsers();
    if (location.state) navigate(location.pathname, { replace: true, state: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const userCountByRoleId = useMemo(() => {
    const counts = new Map<number, number>();
    for (const u of users ?? []) counts.set(u.roleId, (counts.get(u.roleId) ?? 0) + 1);
    return counts;
  }, [users]);

  const filtered = (roles ?? []).filter((r) => r.name.toLowerCase().includes(search.trim().toLowerCase()));

  const memberCount = (r: RoleRecord) => {
    if (!canListUsers || usersFailed) return t("common.unavailable");
    return users === null ? "—" : userCountByRoleId.get(r.id) ?? 0;
  };

  const columns: RegisterColumn<RoleRecord>[] = [
    {
      key: "role", label: t("list.columns.role"),
      render: (r) => (
        <>
          <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, flexWrap: "wrap" }}>
            <Typography component="span" sx={{ fontWeight: 700, fontSize: 14 }}>{r.name}</Typography>
            {r.sodConflicts && r.sodConflicts.length > 0 && (
              <Tooltip title={t("list.sodTooltip", { conflicts: r.sodConflicts.join("; ") })}>
                {/* Span wrapper: Tooltip needs a child that holds a ref. */}
                <Box component="span" sx={{ display: "inline-flex" }}>
                  <ToneBadge tone="action" label={t("list.sodBadge")} />
                </Box>
              </Tooltip>
            )}
          </Box>
          {r.description && <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{r.description}</Typography>}
        </>
      )
    },
    { key: "type", label: t("list.columns.type"), render: (r) => <MetaBadge label={r.isSystemRole ? t("list.typeSystem") : t("list.typeCustom")} locked={r.isSystemRole} /> },
    { key: "status", label: t("list.columns.status"), render: (r) => <StatusBadge status={r.isActive ? "Active" : "Inactive"} /> },
    { key: "users", label: t("list.columns.users"), numeric: true, render: memberCount },
    {
      key: "actions", label: t("list.columns.actions"), align: "right", width: 64,
      // The whole row opens the role too; this makes the action visible.
      render: (r) => (
        <Tooltip title={t("list.editRole")}>
          <IconButton
            size="small"
            aria-label={t("list.editAria", { name: r.name })}
            onClick={(e) => { e.stopPropagation(); navigate(`/roles/${r.id}`); }}
          >
            <EditOutlinedIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      )
    }
  ];

  return (
    <>
      <PageHeader title={t("list.title")} subtitle={t("list.subtitle")} />
      {message && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setMessage(null)}>{message}</Alert>}
      {rolesFailed && <LoadErrorAlert message={t("list.loadError")} onRetry={loadRoles} sx={{ mb: 2 }} />}
      {usersFailed && <LoadErrorAlert message={t("list.usersLoadError")} onRetry={loadUsers} sx={{ mb: 2 }} />}

      <Paper sx={{ p: 2, mb: 2, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 2, flexWrap: "wrap" }}>
        <TextField
          size="small"
          placeholder={t("list.searchPlaceholder")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          sx={{ minWidth: { xs: "100%", sm: 260 } }}
          slotProps={{ htmlInput: { "aria-label": t("list.searchLabel") },
            input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }
          }}
        />
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => navigate("/roles/new")}>
          {t("list.create")}
        </Button>
      </Paper>

      {!(rolesFailed && roles === null) && (
        <RegisterTable
          label={t("list.title")}
          scrollableRegionLabel={t("list.title")}
          columns={columns}
          rows={filtered}
          getRowId={(r) => r.id}
          loading={roles === null}
          onRowClick={(r) => navigate(`/roles/${r.id}`)}
          empty={{ title: t("list.noMatch", { search }) }}
        />
      )}
    </>
  );
}
