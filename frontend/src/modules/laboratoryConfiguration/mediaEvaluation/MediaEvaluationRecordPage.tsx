import { useCallback, useRef, useState } from "react";
import { Alert, Box, Button, Link, Skeleton, Stack, Tab, Tabs, Typography } from "@mui/material";
import axios from "axios";
import { Link as RouterLink, useLocation, useParams, useSearchParams } from "react-router-dom";
import { AuditHistoryList } from "../../../components/AuditHistoryDialog";
import { useBreadcrumb } from "../../../components/breadcrumbContext";
import { DraftGuard } from "../../../components/DraftGuard";
import { LabPage } from "../../../components/lab";
import { LoadErrorAlert, LoadFailuresAlert } from "../../../components/LoadErrorAlert";
import { StatusBadge } from "../../../components/StatusBadge";
import { useAuth } from "../../../contexts/AuthContext";
import { useTranslation } from "../../../i18n";
import { AccessNotAvailable } from "../../../pages/AccessNotAvailable";
import { PERMISSIONS } from "../../../routes/routes";
import { ifMatch } from "../../../services/apiClient";
import { evaluationTypeLabel } from "../../../services/masterDataOptions";
import { getErrorMessage } from "../../../utils/errorMessage";
import { backTo, positiveInt } from "../../retention/pageAddress";
import { EvaluationChallengeCard, type EvaluationChallengeCardProps } from "./components/EvaluationChallengeCard";
import { MediaEvaluationService } from "./services/MediaEvaluationService";
import type {
  ChallengeFormState,
  MediaEvaluationChallenge
} from "./types/mediaEvaluationTypes";
import { buildChallengeResultPayload, isReferenceChanged, type ChallengeValidationErrors } from "./mediaEvaluationHelpers";
import { useEvaluationRecord } from "./useEvaluationRecord";
import { useEvaluationSources } from "./useEvaluationSources";
import { usePhotoRequirement } from "./usePhotoRequirement";

const LIST_PATH = "/laboratory-configuration/media-evaluation";

type RecordTab = "evaluation" | "history";

export function MediaEvaluationRecordPage() {
  const { id: rawId = "" } = useParams();
  const id = positiveInt(rawId);
  const back = backTo(LIST_PATH, useLocation().state);

  if (id === undefined) {
    return <AccessNotAvailable />;
  }

  return <MediaEvaluationRecord key={id} id={id} back={back} />;
}

function MediaEvaluationRecord({ id, back }: { id: number; back: string }) {
  const { t } = useTranslation("labConfig");
  const { permissions } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();

  const canExecutePhotos = permissions.includes(PERMISSIONS.TEST_WORKFLOW_EXECUTE);
  const canManageCryovials = permissions.includes(PERMISSIONS.CRYOVIALS_MANAGE);
  const canViewAudit = permissions.includes(PERMISSIONS.AUDIT_VIEW);
  const canPrepareMedia = permissions.includes(PERMISSIONS.MEDIA_PREPARE);
  const canReadDisks = permissions.includes(PERMISSIONS.MATERIALS_MANAGE);

  const { evaluation, notFound, loading, loadFailed, reload: loadEvaluation } = useEvaluationRecord(id);
  const sources = useEvaluationSources(evaluation, {
    canManageCryovials,
    canReadDisks,
    canReadReferenceLots: canPrepareMedia
  });
  const { cryovials, disks, incubators, referenceLotOptions } = sources;

  const [forms, setForms] = useState<Record<number, ChallengeFormState>>({});
  const [formErrors, setFormErrors] = useState<Record<number, ChallengeValidationErrors>>({});
  const [dirtySources, setDirtySources] = useState<Record<number, boolean>>({});
  const [busySources, setBusySources] = useState<Record<number, boolean>>({});
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [sourceRefreshKey, setSourceRefreshKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const photoRequirement = usePhotoRequirement(evaluation?.media?.material?.sectionId, evaluation?.evaluationType);
  useBreadcrumb(evaluation?.media?.lotNumber ?? null);

  const rawTab = searchParams.get("tab") ?? "evaluation";
  const activeTab: RecordTab = rawTab === "history" ? "history" : "evaluation";
  const setTab = (next: RecordTab) => {
    const params = new URLSearchParams(searchParams);
    if (next === "evaluation") params.delete("tab");
    else params.set("tab", next);
    setSearchParams(params, { replace: true, state: location.state });
  };

  const setField = useCallback(<K extends keyof ChallengeFormState>(
    challengeId: number,
    key: K,
    value: ChallengeFormState[K]
  ) => {
    setForms((prev) => ({ ...prev, [challengeId]: { ...prev[challengeId], [key]: value } }));
    setFormErrors((prev) => ({
      ...prev,
      [challengeId]: {
        ...prev[challengeId],
        ...(key === "oldMediaCount" ? { oldMediaCount: undefined } : {}),
        ...(key === "newMediaCount" ? { newMediaCount: undefined } : {}),
        ...(key === "growthObserved" || key === "manualConform" || key === "isTurbid" ? { resultChoice: undefined } : {}),
        ...(key === "observedDescription" ? { observedDescription: undefined } : {})
      }
    }));
  }, []);

  // One setter per challenge that stays the same between renders.
  const fieldSettersRef = useRef(new Map<number, EvaluationChallengeCardProps["onSetField"]>());
  const setFieldFor = (challengeId: number) => {
    let setter = fieldSettersRef.current.get(challengeId);
    if (!setter) {
      setter = (key, value) => setField(challengeId, key, value);
      fieldSettersRef.current.set(challengeId, setter);
    }
    return setter;
  };

  // Point 9: filter cryovials ONLY by server-supplied isExpired (never new Date()).
  const cryovialOptionsFor = (organismId: number) =>
    cryovials.filter(
      (c) =>
        c.approvalStatus === "Approved" &&
        !c.isDestroyed &&
        c.isExpired !== true &&
        c.organismId === organismId
    );

  // Only disks the server marks as in stock: an expired or used-up disk is not offered.
  const diskOptionsFor = (organismId: number) =>
    disks.filter((d) => d.organismId === organismId && d.status === "InStock");

  // Someone else changed it: read the evaluation and everything it offers again, and say only what happened.
  const handleConflict = async () => {
    sources.reload();
    setSourceRefreshKey((k) => k + 1);
    const read = await loadEvaluation();
    setMessage({
      text: t(read ? "mediaEvaluation.record.conflictMessage" : "mediaEvaluation.record.conflictReloadFailed"),
      ok: false
    });
  };

  const sourceAssigned = async (text: string) => {
    setMessage({ text, ok: true });
    await loadEvaluation();
    sources.reload();
    setSourceRefreshKey((k) => k + 1);
  };

  const recordIncubation = async (challenge: MediaEvaluationChallenge) => {
    const incubatorEquipmentId = forms[challenge.id]?.incubatorEquipmentId;
    if (!incubatorEquipmentId || savingRef.current || saving) return;
    savingRef.current = true;
    setSaving(true);
    setMessage(null);
    const config = challenge.version != null ? ifMatch(challenge.version) : undefined;
    try {
      await MediaEvaluationService.recordIncubation(challenge.id, Number(incubatorEquipmentId), config);
      setMessage({ text: t("mediaEvaluation.page.incubationRecorded"), ok: true });
      await loadEvaluation();
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 409) {
        await handleConflict();
      } else {
        setMessage({ text: getErrorMessage(err, t("mediaEvaluation.page.incubationError")), ok: false });
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const recordResult = async (challenge: MediaEvaluationChallenge) => {
    if (!evaluation || savingRef.current || saving) return;
    const form = forms[challenge.id] ?? {};
    const { payload, errors } = buildChallengeResultPayload(
      evaluation.evaluationType,
      challenge,
      form,
      t
    );
    if (!payload) {
      setFormErrors((prev) => ({ ...prev, [challenge.id]: errors }));
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setMessage(null);
    const config = challenge.version != null ? ifMatch(challenge.version) : undefined;
    try {
      await MediaEvaluationService.recordResult(challenge.id, payload, config);
      setMessage({ text: t("mediaEvaluation.page.resultRecorded"), ok: true });
      setForms((prev) => {
        const next = { ...prev };
        delete next[challenge.id];
        return next;
      });
      await loadEvaluation();
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 409) {
        await handleConflict();
      } else {
        setMessage({ text: getErrorMessage(err, t("mediaEvaluation.page.resultError")), ok: false });
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const hasDirtyForm =
    Object.values(dirtySources).some(Boolean) ||
    Object.entries(forms).some(([cId, f]) => {
      const challenge = evaluation?.challenges.find((ch) => ch.id === Number(cId));
      if (!challenge || challenge.outcome) return false;
      return Boolean(
        // Once the incubation is recorded the chosen incubator is saved, not typed.
        (f.incubatorEquipmentId && !challenge.incubation) ||
          f.oldMediaCount ||
          f.newMediaCount ||
          isReferenceChanged(f) ||
          f.growthObserved ||
          f.observedDescription ||
          f.manualConform ||
          f.isTurbid
      );
    });

  // While something is being saved the user cannot leave without being asked.
  const busy = saving || Object.values(busySources).some(Boolean);

  const backLink = (
    <Box>
      <Link component={RouterLink} to={back} sx={{ fontSize: 13, fontWeight: 600 }}>
        ← {t("mediaEvaluation.record.backToEvaluations")}
      </Link>
    </Box>
  );

  if (loading) {
    return (
      <LabPage title={t("mediaEvaluation.register.pageTitle")} lead={backLink}>
        <Skeleton variant="rounded" height={180} />
      </LabPage>
    );
  }

  if (notFound) {
    return <AccessNotAvailable />;
  }

  if (!evaluation) {
    return (
      <LabPage title={t("mediaEvaluation.register.pageTitle")} lead={backLink}>
        <LoadErrorAlert message={t("mediaEvaluation.record.loadError")} onRetry={() => void loadEvaluation()} />
      </LabPage>
    );
  }

  const mediaName = evaluation.media?.material?.materialName ?? "—";
  const lotNumber = evaluation.media?.lotNumber ?? `#${evaluation.id}`;

  return (
    <LabPage
      title={`${lotNumber} · ${evaluationTypeLabel(evaluation.evaluationType)}`}
      lead={backLink}
      actions={
        canPrepareMedia && evaluation.mediaId ? (
          <Button
            component={RouterLink}
            to={`/laboratory-configuration/media/${evaluation.mediaId}`}
            variant="outlined"
            sx={{ whiteSpace: "nowrap", minHeight: { xs: 44, sm: 36 } }}
          >
            {t("mediaEvaluation.record.openMediaLot")}
          </Button>
        ) : undefined
      }
    >
        {/* While a step is being saved the question says so: the answer would not be seen after leaving. */}
        <DraftGuard
          dirty={hasDirtyForm || busy}
          guardSearch={false}
          title={busy ? t("mediaEvaluation.record.leaveWhileSaving.title") : undefined}
          message={busy ? t("mediaEvaluation.record.leaveWhileSaving.message") : undefined}
          confirmText={busy ? t("mediaEvaluation.record.leaveWhileSaving.confirm") : undefined}
        />
        <Stack direction="row" spacing={1.25} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap", mt: -1 }}>
          <StatusBadge status={evaluation.status} label={t(`mediaEvaluation.register.statuses.${evaluation.status}`)} />
          {evaluation.outcome && <StatusBadge status={evaluation.outcome} />}
          <Typography sx={{ fontSize: 13, color: "text.secondary" }}>
            {t("mediaEvaluation.record.subtitleMeta", {
              media: mediaName,
              count: evaluation.challenges.length
            })}
          </Typography>
        </Stack>

        {loadFailed && (
          <LoadErrorAlert message={t("mediaEvaluation.record.loadError")} onRetry={() => void loadEvaluation()} />
        )}

        <LoadFailuresAlert failed={sources.failedNames} onRetry={sources.reload} />

        {photoRequirement.failed && (
          <LoadErrorAlert
            message={t("common:photos.settingsLoadFailed")}
            onRetry={photoRequirement.retry}
          />
        )}

        {message && (
          <Alert severity={message.ok ? "success" : "error"} onClose={() => setMessage(null)}>
            {message.text}
          </Alert>
        )}

        <Tabs
          value={activeTab}
          onChange={(_, v: RecordTab) => setTab(v)}
          sx={{ borderBottom: 1, borderColor: "divider" }}
        >
          <Tab value="evaluation" label={t("mediaEvaluation.record.tabs.evaluation")} />
          <Tab value="history" label={t("mediaEvaluation.record.tabs.history")} />
        </Tabs>

        {/* Kept mounted while History is shown, so nothing typed or chosen is lost. */}
        <Box hidden={activeTab !== "evaluation"}>
          <Stack spacing={2}>
            {evaluation.challenges.length === 0 && (
              <Alert severity="warning">{t("mediaEvaluation.record.noChallenges")}</Alert>
            )}
            {evaluation.challenges.map((c) => (
              <EvaluationChallengeCard
                key={c.id}
                challenge={c}
                evaluationType={evaluation.evaluationType}
                evaluationCompleted={evaluation.status === "Completed"}
                form={forms[c.id] ?? {}}
                errors={formErrors[c.id] ?? {}}
                batches={cryovialOptionsFor(c.organismId)}
                disks={diskOptionsFor(c.organismId)}
                incubators={incubators}
                referenceLotOptions={referenceLotOptions}
                batchesFailed={sources.failed.cryovials}
                disksFailed={sources.failed.disks}
                batchesPending={sources.cryovialsPending}
                disksPending={sources.disksPending}
                canReadDisks={canReadDisks}
                canReadReferenceLots={canPrepareMedia}
                onRetryLists={sources.reload}
                onSourceBusyChange={(value) => setBusySources((prev) => ({ ...prev, [c.id]: value }))}
                canManageCryovials={canManageCryovials}
                canExecutePhotos={canExecutePhotos}
                photoRequired={photoRequirement.required}
                refreshKey={sourceRefreshKey}
                saving={saving}
                onSetField={setFieldFor(c.id)}
                onSourceAssigned={sourceAssigned}
                onSourceError={(text) => setMessage({ text, ok: false })}
                onConflict={handleConflict}
                onSourceDirtyChange={(dirty) => setDirtySources((prev) => ({ ...prev, [c.id]: dirty }))}
                onRecordIncubation={() => void recordIncubation(c)}
                onRecordResult={() => void recordResult(c)}
              />
            ))}
          </Stack>
        </Box>

        {activeTab === "history" && (
          canViewAudit ? (
            <AuditHistoryList entityName="MediaEvaluation" entityId={evaluation.id} />
          ) : (
            <Alert severity="info">{t("mediaEvaluation.record.historyNoPermission")}</Alert>
          )
        )}
    </LabPage>
  );
}
