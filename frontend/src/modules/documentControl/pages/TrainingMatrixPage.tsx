import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert, Box, Button, ButtonBase, CircularProgress, Drawer, IconButton, Link, Paper, Stack, Tab, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, Tabs, Typography, useMediaQuery, useTheme
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { Link as RouterLink, useSearchParams } from "react-router-dom";
import { KpiStrip, LabPage } from "../../../components/lab";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { useTranslation } from "../../../i18n";
import { monospaceFontFamily } from "../../../theme/palette";
import { getErrorMessage, serverMessage } from "../../../utils/errorMessage";
import { RegisterFilterBar } from "../../laboratoryConfiguration/shared/RegisterFilterBar";
import { TrainingCell, TrainingCellBadge } from "../components/TrainingCell";
import { phoneTarget } from "../documentControlStyles";
import { documentControlService } from "../services/documentControlService";
import { trainingMatrixService } from "../services/trainingMatrixService";
import type { DocumentDepartmentDto } from "../types/documentControlTypes";
import type {
  DocumentComplianceDetailDto, TrainingMatrixCellDto, TrainingMatrixDocumentHeaderDto, TrainingMatrixGridDto,
  TrainingMatrixUserHeaderDto, UserComplianceDetailDto
} from "../types/trainingMatrixTypes";

const STATUSES = ["Qualified", "Pending", "Overdue", "TrainedOnSupersededOnly"];

type Panel =
  | { kind: "user"; id: number; name: string; detail: UserComplianceDetailDto | null; error: string | null }
  | { kind: "document"; id: number; name: string; detail: DocumentComplianceDetailDto | null; error: string | null };

const nameLink = { fontWeight: 700, display: "inline-flex", alignItems: "center", minHeight: { xs: 44, sm: 24 }, textAlign: "start" } as const;

export function TrainingMatrixPage() {
  const { t } = useTranslation("documentControl");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  // The filters are in the address, so a number elsewhere can open exactly this view.
  const [params, setParams] = useSearchParams();
  const status = STATUSES.includes(params.get("status") ?? "") ? (params.get("status") as string) : "";
  const departmentId = /^\d+$/.test(params.get("departmentId") ?? "") ? (params.get("departmentId") as string) : "";
  const setFilter = (key: string, value: string) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    }, { replace: true });

  const [departments, setDepartments] = useState<DocumentDepartmentDto[]>([]);
  const [departmentsFailed, setDepartmentsFailed] = useState(false);
  const [grid, setGrid] = useState<TrainingMatrixGridDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [panel, setPanel] = useState<Panel | null>(null);
  const [by, setBy] = useState<"person" | "document">("person");
  const [shown, setShown] = useState<number[]>([]);

  useEffect(() => {
    documentControlService.getDepartments().then(setDepartments).catch(() => setDepartmentsFailed(true));
  }, []);

  const loadRef = useRef(0);
  const load = useCallback(async () => {
    // A late answer for filters since changed must not replace the newer one.
    const ticket = ++loadRef.current;
    setLoading(true);
    setError(null);
    try {
      const data = await trainingMatrixService.getMatrixGrid({
        departmentId: departmentId ? Number(departmentId) : undefined,
        complianceStatus: status || undefined
      });
      if (ticket === loadRef.current) setGrid(data);
    } catch (err: unknown) {
      if (ticket === loadRef.current) {
        setGrid(null);
        setError(serverMessage(err) ?? getErrorMessage(err, t("trainingMatrix.loadError")));
      }
    } finally {
      if (ticket === loadRef.current) setLoading(false);
    }
  }, [departmentId, status, t]);

  useEffect(() => { void load(); }, [load]);

  const openUser = async (user: TrainingMatrixUserHeaderDto) => {
    const base = { kind: "user" as const, id: user.userId, name: user.fullName };
    setPanel({ ...base, detail: null, error: null });
    try {
      const detail = await trainingMatrixService.getUserCompliance(user.userId);
      setPanel((now) => (now?.kind === "user" && now.id === user.userId ? { ...base, detail, error: null } : now));
    } catch (err: unknown) {
      const message = serverMessage(err) ?? getErrorMessage(err, t("trainingMatrix.panelError"));
      setPanel((now) => (now?.kind === "user" && now.id === user.userId ? { ...base, detail: null, error: message } : now));
    }
  };

  const openDocument = async (doc: TrainingMatrixDocumentHeaderDto) => {
    const base = { kind: "document" as const, id: doc.documentMasterId, name: `${doc.companyDocumentCode}: ${doc.title}` };
    setPanel({ ...base, detail: null, error: null });
    try {
      const detail = await trainingMatrixService.getDocumentCompliance(doc.documentMasterId);
      setPanel((now) => (now?.kind === "document" && now.id === doc.documentMasterId ? { ...base, detail, error: null } : now));
    } catch (err: unknown) {
      const message = serverMessage(err) ?? getErrorMessage(err, t("trainingMatrix.panelError"));
      setPanel((now) => (now?.kind === "document" && now.id === doc.documentMasterId ? { ...base, detail: null, error: message } : now));
    }
  };

  const cells = new Map<string, TrainingMatrixCellDto>((grid?.cells ?? []).map((c) => [`${c.userId}_${c.documentMasterId}`, c]));
  const q = search.trim().toLowerCase();
  const users = (grid?.users ?? []).filter((u) => !q || [u.fullName, u.username, u.roleName].some((v) => v.toLowerCase().includes(q)));
  const documents = grid?.documents ?? [];
  const matchingUsers = grid?.totalMatchingUsers ?? 0;
  const matchingDocuments = grid?.totalMatchingDocuments ?? 0;
  const cut = !!grid && (matchingUsers > grid.totalUsers || matchingDocuments > grid.totalDocuments);

  // With a status filter the server leaves the other cells out: that is not "not assigned".
  const cellView = (userId: number, documentMasterId: number) => {
    const cell = cells.get(`${userId}_${documentMasterId}`);
    if (cell) return <TrainingCell cell={cell} />;
    return <Typography variant="body2" sx={{ color: "text.secondary" }}>{t("trainingMatrix.otherState")}</Typography>;
  };

  const codeLink = (code: string, documentMasterId: number) => (
    <Link component={RouterLink} to={`/document-control/documents/${documentMasterId}`} sx={{ ...nameLink, fontFamily: monospaceFontFamily, whiteSpace: "nowrap" }}>
      {code}
    </Link>
  );
  const userButton = (user: TrainingMatrixUserHeaderDto) => (
    <Link component="button" type="button" onClick={() => void openUser(user)} sx={nameLink}>{user.fullName}</Link>
  );
  const documentButton = (doc: TrainingMatrixDocumentHeaderDto) => (
    <Button type="button" size="small" variant="text" onClick={() => void openDocument(doc)} sx={{ ...phoneTarget, px: 0.5 }}
      aria-label={t("trainingMatrix.peopleFor", { code: doc.companyDocumentCode })}>
      {t("trainingMatrix.people")}
    </Button>
  );
  const documentHead = (doc: TrainingMatrixDocumentHeaderDto) => (
    <Box>
      {codeLink(doc.companyDocumentCode, doc.documentMasterId)}
      <Typography variant="caption" sx={{ display: "block", color: "text.secondary" }}>
        {t("trainingMatrix.currentRev", { rev: doc.currentEffectiveRevisionNumber || "—" })}
      </Typography>
      {documentButton(doc)}
    </Box>
  );

  // Phone: one list per person or per document; the counts are of the rows the server sent.
  const phoneList = () => {
    const groups = by === "person"
      ? users.map((u) => ({
          id: u.userId,
          head: <Box>{userButton(u)}<Typography variant="caption" sx={{ display: "block", color: "text.secondary" }}>{u.roleName}</Typography></Box>,
          name: u.fullName,
          items: documents.map((d) => ({ key: d.documentMasterId, label: codeLink(d.companyDocumentCode, d.documentMasterId), cell: cells.get(`${u.userId}_${d.documentMasterId}`) }))
        }))
      : documents.map((d) => ({
          id: d.documentMasterId,
          head: documentHead(d),
          name: d.companyDocumentCode,
          items: users.map((u) => ({ key: u.userId, label: <Typography variant="body2" sx={{ fontWeight: 700 }}>{u.fullName}</Typography>, cell: cells.get(`${u.userId}_${d.documentMasterId}`) }))
        }));
    return (
      <Paper variant="outlined">
        {groups.map((group) => {
          const open = shown.includes(group.id);
          return (
            <Box key={group.id} sx={{ p: 1.5, borderBottom: 1, borderColor: "divider" }}>
              <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 1 }}>
                {group.head}
                <Button type="button" variant="outlined" size="small" aria-expanded={open} sx={phoneTarget}
                  aria-label={t("common.namedControl", { action: t(open ? "trainingMatrix.hide" : "trainingMatrix.show"), subject: group.name })}
                  onClick={() => setShown((now) => (open ? now.filter((id) => id !== group.id) : [...now, group.id]))}>
                  {t(open ? "trainingMatrix.hide" : "trainingMatrix.show")}
                </Button>
              </Box>
              <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap", mt: 0.5 }}>
                {STATUSES.map((s) => {
                  const count = group.items.filter((i) => i.cell?.cellStatus === s).length;
                  return count > 0 ? <TrainingCellBadge key={s} status={s} count={count} /> : null;
                })}
              </Stack>
              {open && group.items.filter((i) => i.cell).map((i) => (
                <Box key={i.key} sx={{ display: "flex", justifyContent: "space-between", gap: 1, py: 1, borderTop: 1, borderColor: "divider", mt: 1 }}>
                  {i.label}
                  {i.cell && <TrainingCell cell={i.cell} />}
                </Box>
              ))}
            </Box>
          );
        })}
      </Paper>
    );
  };

  const table = () => (
    <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: "70vh" }} tabIndex={0} role="region" aria-label={t("trainingMatrix.tableAria")}>
      <Table stickyHeader size="small" aria-label={t("trainingMatrix.title")}>
        <TableHead>
          <TableRow>
            <TableCell sx={{ minWidth: 180, left: 0, zIndex: 3, fontWeight: 700 }}>{t("trainingMatrix.personnelRole")}</TableCell>
            {documents.map((doc) => <TableCell key={doc.documentMasterId} sx={{ minWidth: 150 }}>{documentHead(doc)}</TableCell>)}
          </TableRow>
        </TableHead>
        <TableBody>
          {users.map((user) => (
            <TableRow key={user.userId}>
              <TableCell component="th" scope="row" sx={{ position: "sticky", left: 0, zIndex: 1, bgcolor: "background.paper" }}>
                {userButton(user)}
                <Typography variant="caption" sx={{ display: "block", color: "text.secondary" }}>{user.roleName}</Typography>
              </TableCell>
              {documents.map((doc) => <TableCell key={doc.documentMasterId}>{cellView(user.userId, doc.documentMasterId)}</TableCell>)}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );

  const tile = (value: number | undefined, key: string, state: string) => ({
    id: key,
    label: t(`trainingMatrix.kpis.${key}`),
    value: value ?? null,
    active: status === state,
    onClick: () => setFilter("status", status === state ? "" : state)
  });

  const panelDetail = panel?.detail;

  return (
    <LabPage
      title={t("trainingMatrix.title")}
      subtitle={t("trainingMatrix.subtitle")}
      actions={
        <Button component={RouterLink} to="/document-control/compliance-dashboard" variant="outlined" sx={phoneTarget}>
          {t("trainingMatrix.complianceDashboard")}
        </Button>
      }
    >
      {error && <LoadErrorAlert message={error} onRetry={() => void load()} />}
      {departmentsFailed && <Alert severity="error">{t("trainingMatrix.departmentsFailed")}</Alert>}

      <KpiStrip
        columns={{ xs: 2, sm: 3, md: 5 }}
        noMargin
        tiles={[
          { id: "personnel", label: t("trainingMatrix.kpis.personnel"), value: grid ? matchingUsers : null },
          tile(grid?.totalCompliantCells, "qualified", "Qualified"),
          tile(grid?.totalPendingCells, "pending", "Pending"),
          tile(grid?.totalOverdueCells, "overdue", "Overdue"),
          tile(grid?.totalSupersededGapCells, "gaps", "TrainedOnSupersededOnly")
        ]}
      />

      <RegisterFilterBar
        search={search}
        onSearch={setSearch}
        searchLabel={t("trainingMatrix.search")}
        selects={[
          {
            label: t("trainingMatrix.department"),
            value: departments.some((d) => String(d.id) === departmentId) ? departmentId : "",
            allLabel: t("trainingMatrix.allDepartments"),
            options: departments.map((d) => ({ value: String(d.id), label: d.name })),
            onChange: (value) => setFilter("departmentId", value)
          },
          {
            label: t("trainingMatrix.status"),
            value: status,
            allLabel: t("trainingMatrix.allStates"),
            options: STATUSES.map((s) => ({ value: s, label: t(`trainingMatrix.statuses.${s}`) })),
            onChange: (value) => setFilter("status", value)
          }
        ]}
        resultCount={grid ? users.length : null}
        onRefresh={() => void load()}
        refreshing={loading}
        onReset={status || departmentId || search ? () => { setSearch(""); setParams({}, { replace: true }); } : undefined}
        countOnFilters
      />

      {cut && grid && (
        <Alert severity="info">
          <strong>{t("trainingMatrix.cut", { users: grid.totalUsers, allUsers: matchingUsers, documents: grid.totalDocuments, allDocuments: matchingDocuments })}</strong>{" "}
          {t("trainingMatrix.cutHint")}
        </Alert>
      )}

      {loading && !grid ? (
        <Box sx={{ display: "flex", justifyContent: "center", py: 6 }}><CircularProgress aria-label={t("trainingMatrix.loading")} /></Box>
      ) : grid && (users.length === 0 || documents.length === 0) ? (
        <Alert severity="info">{t("trainingMatrix.empty")}</Alert>
      ) : grid && (isPhone ? (
        <>
          <Tabs value={by} onChange={(_, next: "person" | "document") => { setBy(next); setShown([]); }} aria-label={t("trainingMatrix.listBy")}>
            <Tab value="person" label={t("trainingMatrix.byPerson")} />
            <Tab value="document" label={t("trainingMatrix.byDocument")} />
          </Tabs>
          {phoneList()}
        </>
      ) : table())}

      <Drawer anchor="right" open={panel !== null} onClose={() => setPanel(null)}
        slotProps={{ paper: { sx: { width: { xs: "100%", sm: 500 }, p: 3 }, role: "dialog", "aria-labelledby": "training-panel-title" } }}>
        {panel && (
          <Stack spacing={2}>
            <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 1 }}>
              <Box>
                <Typography id="training-panel-title" component="h2" variant="h6" sx={{ fontWeight: 700 }}>
                  {t(panel.kind === "user" ? "trainingMatrix.userPanel" : "trainingMatrix.documentPanel")}
                </Typography>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>{panel.name}</Typography>
                {panel.kind === "user" && panel.detail && (
                  <Typography variant="caption" sx={{ color: "text.secondary" }}>
                    {[panel.detail.username, panel.detail.roleName, panel.detail.departmentName].filter(Boolean).join(" · ")}
                  </Typography>
                )}
              </Box>
              <IconButton aria-label={t("trainingMatrix.closePanel")} onClick={() => setPanel(null)} sx={{ minWidth: 44, minHeight: 44 }}><CloseIcon /></IconButton>
            </Box>
            {panel.error && <Alert severity="error">{panel.error}</Alert>}
            {!panel.error && !panelDetail && <CircularProgress aria-label={t("trainingMatrix.loading")} />}
            {panel.kind === "user" && panel.detail && (
              <>
                <Paper variant="outlined" sx={{ p: 2 }}>
                  <Typography variant="caption" sx={{ color: "text.secondary" }}>{t("trainingMatrix.score")}</Typography>
                  <Typography variant="h4" sx={{ fontWeight: 700, color: "primary.main" }}>{panel.detail.complianceRatePercentage} %</Typography>
                  <Typography variant="body2">
                    {t("trainingMatrix.documentsQualified", { completed: panel.detail.completedDocuments, total: panel.detail.totalRequiredDocuments })}
                  </Typography>
                </Paper>
                <Typography component="h3" variant="subtitle1" sx={{ fontWeight: 700 }}>{t("trainingMatrix.documentTraining")}</Typography>
                <Paper variant="outlined">
                  {panel.detail.documentStatuses.map((cell) => (
                    <Box key={cell.documentMasterId} sx={{ p: 1.5, borderBottom: 1, borderColor: "divider", display: "flex", justifyContent: "space-between", gap: 1 }}>
                      <Box>
                        {codeLink(cell.companyDocumentCode, cell.documentMasterId)}
                        <Typography variant="caption" sx={{ display: "block", color: "text.secondary" }}>
                          {t("trainingMatrix.currentRev", { rev: cell.currentEffectiveRevisionNumber || "—" })}
                          {cell.assignedRevisionNumber ? ` · ${t("trainingMatrix.assignedRev", { rev: cell.assignedRevisionNumber })}` : ""}
                        </Typography>
                      </Box>
                      <TrainingCell cell={cell} />
                    </Box>
                  ))}
                </Paper>
              </>
            )}
            {panel.kind === "document" && panel.detail && (
              <>
                <KpiStrip columns={{ xs: 2 }} noMargin tiles={[
                  { id: "done", label: t("trainingMatrix.kpis.qualified"), value: panel.detail.completedUserCount },
                  { id: "late", label: t("trainingMatrix.kpis.overdue"), value: panel.detail.overdueUserCount }
                ]} />
                <Paper variant="outlined">
                  {panel.detail.userStatuses.map((cell) => (
                    <Box key={cell.userId} sx={{ p: 1.5, borderBottom: 1, borderColor: "divider", display: "flex", justifyContent: "space-between", gap: 1 }}>
                      <Typography variant="body2" sx={{ fontWeight: 700 }}>{cell.userName}</Typography>
                      <TrainingCell cell={cell} />
                    </Box>
                  ))}
                </Paper>
              </>
            )}
          </Stack>
        )}
      </Drawer>
    </LabPage>
  );
}
