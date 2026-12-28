import { useCallback, useState } from "react";
import type { ReactNode } from "react";
import { Alert, AlertTitle, Box, Breadcrumbs, Button, Link, Paper, Stack, Tab, Tabs, Typography } from "@mui/material";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutlined";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import { DirectionalIcon } from "../../../components/DirectionalIcon";
import { Trans } from "react-i18next";
import { Link as RouterLink, useLocation, useParams, useSearchParams } from "react-router-dom";
import { AuditHistoryList } from "../../../components/AuditHistoryDialog";
import { useBreadcrumb } from "../../../components/breadcrumbContext";
import { DraftGuard } from "../../../components/DraftGuard";
import { PrintLabelButton } from "../../../components/labels/PrintLabelButton";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { LabPage } from "../../../components/lab";
import { RecordFacts } from "../../../components/RecordFacts";
import { CertificateLink } from "./components/CertificateLink";
import type { Fact } from "../../../components/RecordFacts";
import { SectionTitle } from "../../../components/SectionTitle";
import { StatusBadge } from "../../../components/StatusBadge";
import { useAuth } from "../../../contexts/AuthContext";
import { useLaboratorySections } from "../../../hooks/useLaboratorySections";
import { useTranslation } from "../../../i18n";
import { PERMISSIONS } from "../../../routes/routes";
import { monospaceFontFamily } from "../../../theme/palette";
import { serverMessage } from "../../../utils/errorMessage";
import { formatLabCalendarDate, formatUtcDateTime } from "../../../utils/formatDate";
import { useTrackRecent } from "../../navigation/useTrackRecent";
import { backTo, positiveInt } from "../../retention/pageAddress";
import { useStabilityRead } from "../../stability/useStabilityRead";
import { PreparationWhereUsedPanel } from "../../testPreparation/components/PreparationWhereUsedPanel";
import { LotPreparationsList } from "./components/LotPreparationsList";
import { MaterialDocumentList } from "./components/MaterialDocumentList";
import { MaterialReleaseDialog } from "./components/MaterialReleaseDialog";
import { UploadMaterialDocumentDialog } from "./components/UploadMaterialDocumentDialog";
import { awaitsDecision, certificateState } from "./materialStatus";
import { MaterialWizard } from "./materialWizard/MaterialWizard";
import { MaterialService } from "./services/MaterialService";
import type { MaterialItem } from "./types/materialTypes";

const LIST = "/inventory/materials";
const TABS = ["overview", "documents", "used", "history"] as const;
type RecordTab = (typeof TABS)[number];

export function MaterialRecordPage() {
  const { t } = useTranslation("inventory");
  const { materialId = "" } = useParams();
  const back = backTo(LIST, useLocation().state);
  const { t: tCommon } = useTranslation();
  const id = positiveInt(materialId);
  // The one way back: it keeps the list's filters, and the layout's own trail is left out.
  const backLink = (crumb?: string) => (
    <Breadcrumbs aria-label={tCommon("breadcrumb.label")} separator="›" sx={{ fontSize: 13 }}>
      <Link component={RouterLink} to={back} aria-label={t("materials.record.back")} sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, py: 0.5, minHeight: 24 }}>
        <DirectionalIcon><ArrowBackIcon sx={{ fontSize: 16 }} /></DirectionalIcon>
        {t("materials.page.title")}
      </Link>
      <Box component="span" aria-current="page" sx={{ color: "text.secondary" }}>{crumb ?? t("materials.record.title")}</Box>
    </Breadcrumbs>
  );
  if (id === undefined) {
    return (
      <LabPage title={t("materials.record.title")} lead={backLink()}>
        <Alert severity="error">{t("materials.record.notFound")}</Alert>
      </LabPage>
    );
  }
  // Keyed by id: another lot never starts with the previous one on screen.
  return <MaterialRecord key={materialId} id={id} backLink={backLink} />;
}

function MaterialRecord({ id, backLink }: { id: number; backLink: (crumb?: string) => ReactNode }) {
  const { t } = useTranslation("inventory");
  const { permissions } = useAuth();
  const canRelease = permissions.includes(PERMISSIONS.MATERIALS_RELEASE);
  const canSeeHistory = permissions.includes(PERMISSIONS.AUDIT_VIEW);
  const { sections } = useLaboratorySections();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();

  const load = useCallback((signal: AbortSignal) => MaterialService.getById(id, signal), [id]);
  const read = useStabilityRead(load);
  const status = (read.error as { response?: { status?: number } } | undefined)?.response?.status;
  // A refused or missing lot takes anything read before off the screen.
  const gone = status === 403 || status === 404;
  const lot = gone ? undefined : read.data;
  // While the lot is read again its version may be old, so nothing that writes is offered.
  const blocked = read.stale;

  useBreadcrumb(lot ? lot.stockId ?? lot.batchNumber : null, false, true);
  useTrackRecent("material", lot?.id);

  const [editing, setEditing] = useState<MaterialItem | null>(null);
  const [releasing, setReleasing] = useState<MaterialItem | null>(null);
  const [releaseDirty, setReleaseDirty] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadDirty, setUploadDirty] = useState(false);
  const [docsDirty, setDocsDirty] = useState(false);
  const [documentsRevision, setDocumentsRevision] = useState(0);
  const [message, setMessage] = useState<string | null>(null);

  const reload = read.retry;
  const documentsChanged = () => {
    setDocumentsRevision((n) => n + 1);
    reload();
  };

  const tabs = TABS.filter((name) => name !== "history" || canSeeHistory);
  const asked = searchParams.get("tab");
  const tab: RecordTab = tabs.find((name) => name === asked) ?? "overview";
  const selectTab = (next: RecordTab) =>
    setSearchParams(
      (previous) => {
        const params = new URLSearchParams(previous);
        if (next === "overview") params.delete("tab");
        else params.set("tab", next);
        return params;
      },
      { replace: true, state: location.state }
    );

  const isExpired = lot?.status === "Expired";

  return (
    <LabPage title={lot?.materialName ?? t("materials.record.title")} lead={backLink(lot ? lot.stockId ?? lot.batchNumber : undefined)}>
      <DraftGuard dirty={releaseDirty || uploadDirty || docsDirty} />

      {status === 404 && <Alert severity="error">{t("materials.record.notFound")}</Alert>}
      {status === 403 && <Alert severity="error">{serverMessage(read.error) || t("materials.record.noAccess")}</Alert>}
      {read.error !== undefined && !gone && <LoadErrorAlert message={t("materials.record.loadFailed")} onRetry={reload} />}
      {!lot && read.error === undefined && (
        <Typography role="status" variant="body2">{t("materials.record.loading")}</Typography>
      )}

      {lot && (
        <Stack spacing={2} aria-busy={read.loading || undefined}>
          <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
            <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap" }}>
              <Box component="span">
                <Box component="span" sx={{ fontFamily: monospaceFontFamily, fontWeight: 700, whiteSpace: "nowrap" }}>{lot.stockId ?? "—"}</Box>
                {" · "}{t("materials.record.lotNo")}{" "}
                <Box component="span" sx={{ fontFamily: monospaceFontFamily, fontWeight: 700 }}>{lot.batchNumber}</Box>
              </Box>
              {lot.useStatus && <StatusBadge status={lot.useStatus} />}
            </Stack>
            {/* On a phone the decision takes the whole first row. */}
            <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap", alignItems: "center", width: { xs: "100%", sm: "auto" } }}>
              {canRelease && awaitsDecision(lot) && (
                <Button variant="contained" size="small" disabled={blocked} onClick={() => setReleasing(lot)} sx={{ width: { xs: "100%", sm: "auto" }, minHeight: { xs: 44, sm: 0 } }}>
                  {t("materials.record.release")}
                </Button>
              )}
              <Button variant="outlined" size="small" disabled={blocked} onClick={() => setEditing(lot)}>
                {t("materials.actions.edit")}
              </Button>
              <Button variant="outlined" size="small" disabled={blocked} onClick={() => setUploadOpen(true)}>
                {t("materials.lot.upload")}
              </Button>
              <PrintLabelButton
                target={{
                  entityType: "MaterialStockLot",
                  entityId: lot.id,
                  code: lot.stockId ?? "",
                  displayName: lot.materialName || lot.stockId || "Stock Lot"
                }}
              />
            </Stack>
          </Stack>

          {message && <Alert severity="success" onClose={() => setMessage(null)}>{message}</Alert>}
          <ProblemBox lot={lot} />

          <Tabs value={tab} onChange={(_, next: RecordTab) => selectTab(next)} aria-label={t("materials.record.tabsLabel")} variant="scrollable" scrollButtons="auto" allowScrollButtonsMobile>
            {tabs.map((name) => (
              <Tab key={name} value={name} label={t(`materials.record.tabs.${name}`)} id={`lot-tab-${name}`} aria-controls="lot-tabpanel" />
            ))}
          </Tabs>
          <Box role="tabpanel" id="lot-tabpanel" aria-labelledby={`lot-tab-${tab}`}>
            {tab === "overview" && (
              <OverviewFacts lot={lot} laboratory={sections.find((s) => s.sectionId === lot.sectionId)?.sectionName} />
            )}
            {tab === "documents" && (
              <Stack spacing={2}>
                <CertificateNotice lot={lot} />
                <SectionTitle>{t("materials.lot.documents")}</SectionTitle>
                <MaterialDocumentList
                  materialId={lot.id}
                  isExpired={isExpired}
                  refreshKey={documentsRevision}
                  onDirtyChange={setDocsDirty}
                  onDocumentChanged={documentsChanged}
                />
              </Stack>
            )}
            {tab === "used" && (
              <Stack spacing={2}>
                <LotPreparationsList materialId={lot.id} />
                <PreparationWhereUsedPanel lot={{ materialId: lot.id }} />
              </Stack>
            )}
            {tab === "history" && <AuditHistoryList key={lot.version} entityName="Material" entityId={lot.id} />}
          </Box>
        </Stack>
      )}

      <MaterialWizard
        open={editing !== null}
        editingItem={editing}
        onClose={() => setEditing(null)}
        onSuccess={(text) => {
          setMessage(text);
          reload();
        }}
      />
      <MaterialReleaseDialog
        open={releasing !== null}
        material={releasing}
        onClose={() => {
          setReleasing(null);
          setReleaseDirty(false);
        }}
        onDirtyChange={setReleaseDirty}
        onReread={reload}
        onSuccess={(text) => {
          setMessage(text);
          reload();
        }}
      />
      {uploadOpen && (
        <UploadMaterialDocumentDialog
          open
          materialId={id}
          onClose={() => setUploadOpen(false)}
          onDirtyChange={setUploadDirty}
          onSuccess={() => {
            setUploadOpen(false);
            documentsChanged();
          }}
        />
      )}
    </LabPage>
  );
}

// Above everything else, only when there is something to say: every thing that stands in the way, each
// with its next step. One thing is one line; more are listed under one heading.
function ProblemBox({ lot }: { lot: MaterialItem }) {
  const { t } = useTranslation("inventory");
  const values = {
    lot: lot.batchNumber,
    date: lot.expiryDate ? formatLabCalendarDate(lot.expiryDate) : "—",
    remaining: `${lot.quantityRemaining} ${lot.unit}`,
    minimum: `${lot.minimumStockLevel ?? "—"} ${lot.unit}`
  };
  const rejected = lot.useStatus === "Rejected" || lot.approvalStatus === "Rejected";
  const expired = lot.useStatus === "Expired" || lot.status === "Expired";
  const usedUp = lot.useStatus === "UsedUp" || lot.status === "Depleted";
  // A lot that is over needs no certificate any more.
  const over = rejected || expired || usedUp;
  const blockers: string[] = [];
  if (rejected) blockers.push("rejected");
  if (expired) blockers.push("expired");
  if (usedUp) blockers.push("usedUp");
  if (awaitsDecision(lot)) blockers.push(over ? "decisionOpen" : "waiting");
  if (!over && (lot.useStatus === "CertificateMissing" || certificateState(lot) === "missing")) blockers.push("certificateMissing");
  // Only a lot that could be used is told that it runs low or should be used before it expires.
  const notes: string[] = [];
  if (blockers.length === 0) {
    if (lot.useStatus === "Low") notes.push("low");
    if (lot.expiresSoon && (lot.useStatus === "ReadyToUse" || lot.useStatus === "Low")) notes.push("expiresSoon");
  }
  const keys = blockers.length > 0 ? blockers : notes;
  if (keys.length === 0) return null;
  const severity = rejected || expired ? "error" : "warning";
  if (keys.length === 1) {
    return <Alert severity={severity}>{t(`materials.record.problems.${keys[0]}`, values)}</Alert>;
  }
  const heading = blockers.length === 0 ? "attention" : over ? "cannotBeUsed" : "cannotBeUsedYet";
  return (
    <Alert severity={severity}>
      <AlertTitle>{t(`materials.record.problems.${heading}`, values)}</AlertTitle>
      <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
        {keys.map((key) => (
          <li key={key}>{t(`materials.record.problems.items.${key}`, values)}</li>
        ))}
      </Box>
    </Alert>
  );
}

function OverviewFacts({ lot, laboratory }: { lot: MaterialItem; laboratory?: string }) {
  const { t } = useTranslation("inventory");
  const fact = (key: string, value: ReactNode): Fact<ReactNode> => ({ label: t(`materials.record.facts.${key}`), value: value || "—" });
  const quantity = (value: number | null | undefined) => (value == null ? "—" : `${value} ${lot.unit}`);
  const certificate = certificateState(lot);
  const atcc = lot.organism?.atccNumber ?? lot.atccNumber;
  const signed = (name: string | null | undefined, at: string | null | undefined) =>
    [name ?? "—", at ? formatUtcDateTime(at) : null].filter(Boolean).join(" · ");
  const decided = lot.approvalStatus === "Approved" || lot.approvalStatus === "Rejected";
  const releaseWord =
    lot.approvalStatus === "Approved" ? "releaseReleased"
    : lot.approvalStatus === "Rejected" ? "releaseRejected"
    : lot.approvalStatus === "PendingReview" ? "releaseWaiting"
    : "releaseNotNeeded";

  const groups: { key: string; facts: Fact<ReactNode>[] }[] = [
    {
      key: "identity",
      facts: [
        fact("type", lot.categoryName || lot.customType || t(`types.${lot.materialType}`)),
        ...(lot.organism?.scientificName ? [fact("organism", lot.organism.scientificName)] : []),
        ...(atcc ? [fact("atcc", atcc)] : []),
        fact("manufacturer", lot.manufacturerName),
        fact("batch", lot.batchNumber),
        fact("stockId", lot.stockId),
        fact("code", lot.code),
        ...(lot.materialType === "ReferenceStandard" || lot.materialType === "PrimaryStandard"
          ? [fact("purity", lot.purity != null ? `${lot.purity}%` : null)]
          : []),
        ...(lot.moisturePercent != null ? [fact("moisture", `${lot.moisturePercent}%`)] : []),
        fact("laboratory", laboratory)
      ]
    },
    {
      key: "quantity",
      facts: [
        fact("remaining", t("materials.record.remainingOf", { remaining: lot.quantityRemaining, received: quantity(lot.quantityReceived) })),
        fact("minimum", quantity(lot.minimumStockLevel)),
        fact("received", formatLabCalendarDate(lot.receivingDate)),
        fact("expiry", lot.expiryDate ? formatLabCalendarDate(lot.expiryDate) : null),
        fact("location", lot.location),
        fact("storage", lot.storageCondition)
      ]
    },
    {
      key: "release",
      facts: [
        fact("release", t(`materials.record.${releaseWord}`)),
        ...(decided ? [fact(lot.approvalStatus === "Approved" ? "releasedBy" : "rejectedBy", signed(lot.approvedByName, lot.approvedAt))] : []),
        ...(decided ? [fact("decisionComment", lot.decisionComment)] : []),
        fact(
          "certificate",
          certificate && (
            // A gap rather than a margin, so the link lines up with the value when it wraps.
            <Box component="span" sx={{ display: "flex", flexWrap: "wrap", columnGap: 1 }}>
              <span>{t(`materials.certificate.${certificate}`)}</span>
              <CertificateLink lot={lot} />
            </Box>
          )
        ),
        fact("receivedBy", signed(lot.createdByName, lot.createdAt))
      ]
    }
  ];

  return (
    <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "minmax(0, 1fr)", lg: "repeat(3, minmax(0, 1fr))" }, alignItems: "stretch" }}>
      {groups.map((group) => (
        <Paper key={group.key} variant="outlined" component="section" aria-labelledby={`lot-group-${group.key}`} sx={{ p: 2 }}>
          <Typography id={`lot-group-${group.key}`} component="h2" variant="subtitle1" sx={{ fontWeight: 700, mb: 1 }}>
            {t(`materials.record.groups.${group.key}`)}
          </Typography>
          <RecordFacts facts={group.facts} />
        </Paper>
      ))}
    </Box>
  );
}

function CertificateNotice({ lot }: { lot: MaterialItem }) {
  const { t } = useTranslation("inventory");
  const certificate = certificateState(lot);
  if (certificate !== "current" && certificate !== "missing") return null;
  const current = certificate === "current";
  return (
    <Alert
      id="lot-coa-eligibility-banner"
      severity={current ? "success" : "warning"}
      icon={current ? <CheckCircleOutlineIcon fontSize="small" /> : <InfoOutlinedIcon fontSize="small" />}
    >
      {current ? (
        <Trans i18nKey="materials.lot.coaSatisfied" ns="inventory" components={{ b: <strong /> }} />
      ) : (
        <>
          <Box component="span" sx={{ display: "block", fontWeight: 600 }}>{t("materials.lot.coaRequired")}</Box>
          {t("materials.lot.coaCannotUse")}
        </>
      )}
    </Alert>
  );
}
