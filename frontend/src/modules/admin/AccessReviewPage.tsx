import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert, Box, Button, FormControlLabel, MenuItem, Stack, Switch, TextField, Typography
} from "@mui/material";
import { toast } from "sonner";
import { PageHeader } from "../../components/PageHeader";
import { LoadingSpinner } from "../../components/LoadingSpinner";
import { LoadErrorAlert } from "../../components/LoadErrorAlert";
import { SectionTitle } from "../../components/SectionTitle";
import { StatusBadge, ToneBadge } from "../../components/StatusBadge";
import { DetailTable, RegisterTable, type DetailColumn, type RegisterColumn } from "../../components/lab";
import { FloatingDialog } from "../../components/FloatingDialog";
import { useSignatureMeaning } from "../../hooks/useSignatureMeaning";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { SignatureDialog } from "../../components/SignatureDialog";
import {
  AccessReviewDetail, AccessReviewFinding, AccessReviewListItem, AccessReviewService, AccessReviewUserEntry, FINDING_KINDS, FindingAction
} from "./services/AccessReviewService";
import { getErrorMessage, serverMessage } from "../../utils/errorMessage";
import { formatAccessReviewMfaState } from "../../utils/mfaStateDisplay";
import { formatUtcDateTime } from "../../utils/formatDate";
import { Ltr } from "../../components/Ltr";
import { i18n, useTranslation } from "../../i18n";

const tl = (key: string, options?: Record<string, unknown>): string => i18n.t(key, { ns: "admin", ...options });
const messageOf = (e: unknown, fallback: string): string => serverMessage(e) ?? getErrorMessage(e, fallback);

type StatusFilter = "All" | "Active" | "Inactive";

// Periodic access review (EU GMP Annex 11 s.12, 21 CFR 11.10(d)(g)). The server
// builds the report and enforces every rule; this page shows the stored report,
// collects findings while the review is a draft, and collects the signature.
// A requested change is made in Users or Roles, never here.
export function AccessReviewPage() {
  const { t } = useTranslation("admin");
  const { t: tc } = useTranslation("common");
  // Every time on this page is a signature or audit-trail time, shown in UTC.
  const formatDate = (iso: string | null) => (iso ? formatUtcDateTime(iso) : t("common.never"));
  const dateBy = (iso: string | null, name: string | null | undefined) => (name ? t("accessReview.dateBy", { date: formatDate(iso), name }) : formatDate(iso));
  const [reviews, setReviews] = useState<AccessReviewListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<AccessReviewDetail | null>(null);
  const [detailError, setDetailError] = useState<{ id: number; message: string } | null>(null);
  const detailRequest = useRef(0);

  const [generating, setGenerating] = useState(false);
  const [periodLabel, setPeriodLabel] = useState("");
  const [reason, setReason] = useState("");
  const [generateError, setGenerateError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("All");
  const [flaggedOnly, setFlaggedOnly] = useState(false);

  const [findingFor, setFindingFor] = useState<AccessReviewUserEntry | null>(null);
  const [kind, setKind] = useState<string>("Other");
  const [findingDetail, setFindingDetail] = useState("");
  const [action, setAction] = useState<FindingAction>("NoChange");
  const [note, setNote] = useState("");
  const [findingError, setFindingError] = useState<string | null>(null);
  const [generateSaving, setGenerateSaving] = useState(false);
  const generateInFlightRef = useRef(false);
  const [findingSaving, setFindingSaving] = useState(false);
  const findingInFlightRef = useRef(false);

  const [signing, setSigning] = useState(false);
  const meaning = useSignatureMeaning(signing ? "AccessReviewSigned" : null);
  const [conclusion, setConclusion] = useState("");

  const loadList = useCallback(() => {
    setError(null);
    AccessReviewService.list()
      .then(setReviews)
      .catch(() => setError(tl("accessReview.loadError")));
  }, []);
  useEffect(loadList, [loadList]);

  const open = (id: number) => {
    const request = ++detailRequest.current;
    setDetailError(null);
    setDetail((prev) => (prev?.id === id ? prev : null));
    AccessReviewService.get(id)
      .then((loaded) => {
        if (request === detailRequest.current) setDetail(loaded);
      })
      .catch((e) => {
        if (request !== detailRequest.current) return;
        const msg = messageOf(e, t("accessReview.openError"));
        setDetailError({ id, message: msg });
        toast.error(msg);
      });
  };

  const generate = async () => {
    if (generateInFlightRef.current || generateSaving) return;
    generateInFlightRef.current = true;
    setGenerateSaving(true);
    setGenerateError(null);
    try {
      const created = await AccessReviewService.generate(periodLabel.trim(), reason.trim());
      toast.success(t("accessReview.generated"));
      setGenerating(false); setPeriodLabel(""); setReason("");
      setDetailError(null);
      setDetail(created);
      loadList();
    } catch (e) {
      setGenerateError(messageOf(e, t("accessReview.generateError")));
    } finally {
      generateInFlightRef.current = false;
      setGenerateSaving(false);
    }
  };

  const isFlagged = (u: AccessReviewUserEntry) => u.dormant || u.neverLoggedIn || u.sodConflicts.length > 0;

  const visibleUsers = useMemo(() => {
    if (!detail) return [];
    const q = search.trim().toLowerCase();
    return detail.snapshot.users.filter((u) =>
      (statusFilter === "All" || (statusFilter === "Active") === u.isActive)
      && (!flaggedOnly || isFlagged(u))
      && (!q || u.username.toLowerCase().includes(q) || u.fullName.toLowerCase().includes(q) || u.roleName.toLowerCase().includes(q)));
  }, [detail, search, statusFilter, flaggedOnly]);

  const defaultKind = (u: AccessReviewUserEntry) =>
    u.sodConflicts.length > 0 ? "SodConflict" : u.dormant ? "Dormant" : u.neverLoggedIn ? "NeverLoggedIn" : "Other";

  const openFinding = (u: AccessReviewUserEntry) => {
    setFindingFor(u); setFindingError(null); setFindingDetail(""); setNote(""); setAction("NoChange");
    setKind(defaultKind(u));
  };

  const generateGuard = useDiscardGuard(periodLabel !== "" || reason !== "", () => {
    setGenerating(false); setPeriodLabel(""); setReason(""); setGenerateError(null);
  });
  const findingGuard = useDiscardGuard(
    findingFor !== null && (findingDetail !== "" || note !== "" || action !== "NoChange" || kind !== defaultKind(findingFor)),
    () => setFindingFor(null)
  );

  const saveFinding = async () => {
    if (!detail || !findingFor || findingInFlightRef.current || findingSaving) return;
    findingInFlightRef.current = true;
    setFindingSaving(true);
    setFindingError(null);
    try {
      await AccessReviewService.addFinding(detail.id, {
        userId: findingFor.userId, kind, detail: findingDetail.trim(), action, note: note.trim() || undefined
      });
      toast.success(t("accessReview.findingRecorded"));
      setFindingFor(null);
      open(detail.id);
      loadList();
    } catch (e) {
      setFindingError(messageOf(e, t("accessReview.findingError")));
    } finally {
      findingInFlightRef.current = false;
      setFindingSaving(false);
    }
  };

  const sign = async (password: string) => {
    if (!detail) return;
    // A refused password or missing conclusion throws back into the dialog.
    const signed = await AccessReviewService.sign(detail.id, password, conclusion);
    toast.success(t("accessReview.signed"));
    setSigning(false); setConclusion("");
    setDetail(signed);
    loadList();
  };

  const exportCsv = () => {
    if (!detail) return;
    AccessReviewService.exportCsv(detail.id).catch((e) => toast.error(messageOf(e, t("accessReview.exportError"))));
  };

  const isDraft = detail?.status === "Draft";
  const canDecide = Boolean(isDraft && detail?.canDecide);

  const reviewColumns: DetailColumn<AccessReviewListItem>[] = [
    { key: "period", label: t("accessReview.period"), render: (r) => r.periodLabel },
    { key: "generated", label: t("accessReview.generatedCol"), render: (r) => dateBy(r.generatedAt, r.generatedByName) },
    { key: "status", label: t("common.status"), render: (r) => <StatusBadge status={r.status} /> },
    {
      key: "flags", label: t("accessReview.flags"),
      render: (r) => t("accessReview.flagsSummary", { dormant: r.summary.dormantUsers, never: r.summary.neverLoggedInUsers, sod: r.summary.sodConflictUsers })
    },
    { key: "findings", label: t("accessReview.findings"), render: (r) => r.findingCount },
    {
      key: "signedBy", label: t("accessReview.signedBy"),
      render: (r) => (r.reviewerName ? t("accessReview.signedByLine", { name: r.reviewerName, date: formatDate(r.signedAt) }) : t("accessReview.notSigned"))
    },
    {
      key: "actions", label: t("common.actions"), align: "end",
      render: (r) => <Button size="small" aria-label={t("accessReview.openAria", { period: r.periodLabel })} onClick={() => open(r.id)}>{t("accessReview.open")}</Button>
    }
  ];

  const accountColumns: RegisterColumn<AccessReviewUserEntry>[] = [
    {
      key: "account", label: t("accessReview.account"),
      render: (u) => (
        <>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {u.username}{" "}
            <Typography variant="caption" color="text.secondary" component="span">{u.fullName}</Typography>
          </Typography>
          {u.signInMethod && (
            <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
              {u.signInMethod === "Directory" ? t("accessReview.companyLogin") : t("accessReview.laboratoryLogin")}{u.isEmergencyAccount ? t("accessReview.emergencySuffix") : ""}
            </Typography>
          )}
        </>
      )
    },
    {
      key: "status", label: t("common.status"),
      render: (u) => (
        <Box>
          <StatusBadge status={u.isActive ? "Active" : "Inactive"} />
          {!u.isActive && u.deactivatedAt && (
            <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
              {t("accessReview.since", { date: formatDate(u.deactivatedAt) })}
            </Typography>
          )}
        </Box>
      )
    },
    {
      key: "role", label: t("common.role"),
      render: (u) => <>{u.roleName} <Typography variant="caption" color="text.secondary" component="span">({u.roleType})</Typography></>
    },
    { key: "secondFactor", label: t("accessReview.secondFactor"), render: (u) => formatAccessReviewMfaState(u.mfaState, tc) },
    {
      key: "permissions", label: t("accessReview.permissions"),
      render: (u) => (
        <Box sx={{ maxWidth: 280 }}>
          <Typography variant="caption">
            {u.permissions.map((p) => (p.hidden ? t("accessReview.hidden", { code: p.code }) : p.code)).join(", ") || t("common.none")}
          </Typography>
        </Box>
      )
    },
    {
      key: "sections", label: t("accessReview.sections"),
      render: (u) => u.sections.map((s) => (s.sectionName ? t("accessReview.sectionOf", { department: s.departmentName, section: s.sectionName }) : t("accessReview.sectionAll", { department: s.departmentName }))).join(", ") || t("common.none")
    },
    { key: "lastSignIn", label: t("accessReview.lastSignIn"), render: (u) => formatDate(u.lastSuccessfulLogin) },
    {
      key: "statusChanges", label: t("accessReview.statusChanges"),
      render: (u) => (u.statusHistory.length === 0 ? t("common.none") : u.statusHistory.map((h) => `${formatDate(h.timestamp)} ${h.action}`).join("; "))
    },
    {
      key: "flags", label: t("accessReview.flags"),
      render: (u) => (
        <Stack direction="row" spacing={0.5} sx={{ flexWrap: "wrap", gap: 0.5 }}>
          {u.sodConflicts.map((conflict) => <ToneBadge key={conflict} tone="detected" wrap label={t("accessReview.sodFlag", { conflict })} />)}
          {u.dormant && <ToneBadge tone="inconclusive" label={t("accessReview.dormant")} />}
          {u.neverLoggedIn && <ToneBadge tone="inconclusive" label={t("accessReview.neverSignedIn")} />}
        </Stack>
      )
    },
    {
      key: "findings", label: t("accessReview.findings"), align: "right",
      render: (u) => (
        <>
          {detail?.findings.filter((f) => f.userId === u.userId).length ?? 0}
          {canDecide && (
            <Button size="small" aria-label={t("accessReview.addFindingFor", { username: u.username })} onClick={() => openFinding(u)}>{t("accessReview.addFinding")}</Button>
          )}
        </>
      )
    }
  ];

  const findingColumns: DetailColumn<AccessReviewFinding>[] = [
    { key: "account", label: t("accessReview.account"), render: (f) => f.username ?? "—" },
    { key: "kind", label: t("accessReview.kind"), render: (f) => f.kind },
    { key: "detail", label: t("accessReview.detail"), render: (f) => f.detail },
    { key: "action", label: t("accessReview.action"), render: (f) => (f.action === "ChangeRequested" ? t("accessReview.changeRequested") : t("accessReview.noChange")) },
    { key: "note", label: t("accessReview.note"), render: (f) => f.note || "—" }
  ];

  return (
    <>
      <PageHeader
        title={t("accessReview.title")}
        subtitle={t("accessReview.subtitle")}
      />
      {error && <LoadErrorAlert message={error} onRetry={loadList} sx={{ mb: 2 }} />}

      <Box component="section" aria-label={t("accessReview.reviews")} sx={{ mb: 2 }}>
        <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
          <SectionTitle>{t("accessReview.reviews")}</SectionTitle>
          <Button variant="contained" onClick={() => { setGenerating(true); setGenerateError(null); }}>{t("accessReview.generate")}</Button>
        </Box>
        {!reviews && !error && <LoadingSpinner />}
        {reviews && (
          <DetailTable
            label={t("accessReview.reviewsTable")}
            columns={reviewColumns}
            rows={reviews}
            getRowId={(r) => r.id}
            selectedRowId={detail?.id ?? null}
            emptyTitle={t("accessReview.noReviews")}
            hover={false}
          />
        )}
      </Box>

      {detailError && (
        <LoadErrorAlert message={detailError.message} onRetry={() => open(detailError.id)} sx={{ mb: 2 }} />
      )}

      {detail && (
        <Box sx={{ mb: 2 }}>
          <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
            <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
              <SectionTitle>{detail.periodLabel}</SectionTitle>
              <Box component="span" sx={{ mt: 1.75 }}><StatusBadge status={detail.status} /></Box>
            </Box>
            <Stack direction="row" spacing={1}>
              <Button variant="outlined" onClick={exportCsv}>{t("accessReview.exportCsv")}</Button>
              {canDecide && <Button variant="contained" onClick={() => setSigning(true)}>{t("accessReview.signReview")}</Button>}
            </Stack>
          </Box>

          {isDraft && !detail.canDecide && (
            <Alert severity="info" sx={{ mb: 1 }}>
              {t("accessReview.qaOnly")}
            </Alert>
          )}

          {!detail.snapshotIntact && (
            <Alert severity="error" sx={{ mb: 1 }}>{t("accessReview.checksumBad")}</Alert>
          )}
          <Box
            component="dl"
            sx={{
              m: 0,
              mb: 1.5,
              display: "grid",
              gridTemplateColumns: { xs: "1fr", sm: "auto 1fr" },
              columnGap: 2,
              rowGap: 0.5,
              fontSize: 13
            }}
          >
            <Box component="dt" sx={{ color: "text.secondary" }}>{t("accessReview.factGenerated")}</Box>
            <Box component="dd" sx={{ m: 0 }}>{dateBy(detail.generatedAt, detail.generatedByName)}</Box>
            <Box component="dt" sx={{ color: "text.secondary" }}>{t("accessReview.factDormant")}</Box>
            <Box component="dd" sx={{ m: 0, fontVariantNumeric: "tabular-nums" }}>{t("accessReview.factDormantValue", { days: detail.snapshot.dormantDays })}</Box>
            <Box component="dt" sx={{ color: "text.secondary" }}>{t("accessReview.factChecksum")}</Box>
            <Box component="dd" sx={{ m: 0, fontFamily: "monospace", overflowWrap: "anywhere" }}><Ltr>{detail.snapshotSha256}</Ltr></Box>
          </Box>
          {detail.status === "Signed" && (
            <Alert severity="success" sx={{ mb: 1 }}>
              {t("accessReview.signedAlert", { name: detail.reviewerName ?? "", date: formatDate(detail.signedAt), conclusion: detail.conclusion ?? "" })}
            </Alert>
          )}

          <Stack direction="row" spacing={2} useFlexGap sx={{ mb: 2, flexWrap: "wrap", alignItems: "center" }}>
            <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>{t("accessReview.chipAccounts", { n: detail.snapshot.summary.totalUsers })}</Typography>
            <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>{t("accessReview.chipActive", { n: detail.snapshot.summary.activeUsers })}</Typography>
            <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>{t("accessReview.chipInactive", { n: detail.snapshot.summary.inactiveUsers })}</Typography>
            {detail.snapshot.summary.dormantUsers > 0 ? (
              <ToneBadge tone="inconclusive" shape="warning" label={t("accessReview.chipDormant", { n: detail.snapshot.summary.dormantUsers })} />
            ) : (
              <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>{t("accessReview.chipDormant", { n: detail.snapshot.summary.dormantUsers })}</Typography>
            )}
            {detail.snapshot.summary.neverLoggedInUsers > 0 ? (
              <ToneBadge tone="inconclusive" shape="warning" label={t("accessReview.chipNever", { n: detail.snapshot.summary.neverLoggedInUsers })} />
            ) : (
              <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>{t("accessReview.chipNever", { n: detail.snapshot.summary.neverLoggedInUsers })}</Typography>
            )}
            {detail.snapshot.summary.sodConflictUsers > 0 ? (
              <ToneBadge tone="detected" shape="warning" label={t("accessReview.chipSod", { n: detail.snapshot.summary.sodConflictUsers })} />
            ) : (
              <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>{t("accessReview.chipSod", { n: detail.snapshot.summary.sodConflictUsers })}</Typography>
            )}
          </Stack>

          <Stack direction="row" spacing={2} sx={{ mb: 1, alignItems: "center", flexWrap: "wrap" }}>
            <TextField size="small" label={t("accessReview.searchAccounts")} value={search} onChange={(e) => setSearch(e.target.value)} />
            <TextField size="small" select label={t("common.status")} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as StatusFilter)} sx={{ minWidth: 120 }}>
              <MenuItem value="All">{t("accessReview.all")}</MenuItem>
              <MenuItem value="Active">{t("common.active")}</MenuItem>
              <MenuItem value="Inactive">{t("common.inactive")}</MenuItem>
            </TextField>
            <FormControlLabel control={<Switch checked={flaggedOnly} onChange={(e) => setFlaggedOnly(e.target.checked)} />} label={t("accessReview.flaggedOnly")} />
          </Stack>

          <RegisterTable
            label={t("accessReview.accountsTable")}
            scrollableRegionLabel={t("accessReview.accountsTable")}
            columns={accountColumns}
            rows={visibleUsers}
            getRowId={(u) => u.userId}
            empty={{ title: tc("components.detailTable.emptyTitle") }}
          />

          <Box sx={{ mt: 2 }}>
            <Typography variant="subtitle1" component="h3">{t("accessReview.findings")}</Typography>
            <DetailTable
              label={t("accessReview.findings")}
              columns={findingColumns}
              rows={detail.findings}
              getRowId={(f) => f.id}
              emptyTitle={t("accessReview.noFindings")}
              hover={false}
            />
          </Box>
        </Box>
      )}

      <FloatingDialog
        open={generating}
        busy={generateSaving}
        onClose={() => { if (!generateSaving) generateGuard.requestClose(); }}
        maxWidth="xs"
        title={t("accessReview.generateTitle")}
        actions={
          <>
            <Button onClick={generateGuard.requestClose} disabled={generateSaving}>{tc("actions.cancel")}</Button>
            <Button variant="contained" onClick={generate} disabled={generateSaving || !reason.trim()}>{t("accessReview.generateButton")}</Button>
          </>
        }
      >
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Typography variant="body2">{t("accessReview.generateIntro")}</Typography>
          {generateError && <Alert severity="error">{generateError}</Alert>}
          <TextField label={t("accessReview.periodLabel")} size="small" value={periodLabel} onChange={(e) => setPeriodLabel(e.target.value)} placeholder="2026 Q4" />
          <TextField label={t("common.reason")} size="small" required multiline minRows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Stack>
      </FloatingDialog>

      <FloatingDialog
        open={Boolean(findingFor)}
        busy={findingSaving}
        onClose={() => { if (!findingSaving) findingGuard.requestClose(); }}
        maxWidth="xs"
        title={t("accessReview.findingFor", { username: findingFor?.username ?? "" })}
        actions={
          <>
            <Button onClick={findingGuard.requestClose} disabled={findingSaving}>{tc("actions.cancel")}</Button>
            <Button variant="contained" onClick={saveFinding} disabled={findingSaving || !findingDetail.trim() || (action === "ChangeRequested" && !note.trim())}>{t("accessReview.recordFinding")}</Button>
          </>
        }
      >
        <Stack spacing={2} sx={{ pt: 1 }}>
          {findingError && <Alert severity="error">{findingError}</Alert>}
          <TextField select size="small" label={t("accessReview.kind")} value={kind} onChange={(e) => setKind(e.target.value)}>
            {FINDING_KINDS.map((k) => <MenuItem key={k} value={k}>{k}</MenuItem>)}
          </TextField>
          <TextField label={t("accessReview.detail")} size="small" required multiline minRows={2} value={findingDetail} onChange={(e) => setFindingDetail(e.target.value)} />
          <TextField select size="small" label={t("accessReview.action")} value={action} onChange={(e) => setAction(e.target.value as FindingAction)}>
            <MenuItem value="NoChange">{t("accessReview.noChange")}</MenuItem>
            <MenuItem value="ChangeRequested">{t("accessReview.changeRequested")}</MenuItem>
          </TextField>
          <TextField label={t("accessReview.note")} size="small" required={action === "ChangeRequested"} multiline minRows={2} value={note} onChange={(e) => setNote(e.target.value)}
            helperText={action === "ChangeRequested" ? t("accessReview.noteHelper") : undefined} />
        </Stack>
      </FloatingDialog>
      {generateGuard.confirmation}
      {findingGuard.confirmation}

      <SignatureDialog
        open={signing}
        stepName={t("accessReview.signReview")}
        confirmLabel={t("accessReview.signReview")}
        meaningStatement={meaning.text ?? ""}
        details={{
          facts: detail ? [
            { label: t("accessReview.period"), value: detail.periodLabel },
            { label: t("accessReview.factAccounts"), value: String(detail.snapshot.summary.totalUsers) },
            { label: t("accessReview.findings"), value: String(detail.findings.length) },
            {
              label: t("accessReview.flags"),
              value: t("accessReview.flagsSummary", {
                dormant: detail.snapshot.summary.dormantUsers,
                never: detail.snapshot.summary.neverLoggedInUsers,
                sod: detail.snapshot.summary.sodConflictUsers
              })
            }
          ] : [],
          warning: detail && !detail.snapshotIntact ? t("accessReview.checksumBad") : undefined
        }}
        showComment
        commentLabel={t("accessReview.conclusion")}
        comment={conclusion}
        onCommentChange={setConclusion}
        onCancel={() => setSigning(false)}
        onConfirm={sign}
      />
    </>
  );
}
