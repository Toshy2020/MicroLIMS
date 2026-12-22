import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Alert, Box, Button, Snackbar, Typography, useTheme } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import RefreshIcon from "@mui/icons-material/Refresh";
import { Trans } from "react-i18next";
import { Link as RouterLink, useNavigate, useSearchParams } from "react-router-dom";
import { LabPage } from "../../../components/lab/LabPage";
import { PartialOutageBanner } from "../../../components/lab/PartialOutageBanner";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { Ltr } from "../../../components/Ltr";
import { WorkspaceSkeleton } from "../../../components/WorkspaceSkeleton";
import { PrintLabelsDialog } from "../../../components/labels/PrintLabelsDialog";
import { usePostCreateLabelPrint } from "../../../components/labels/usePostCreateLabelPrint";
import { useAuth } from "../../../contexts/AuthContext";
import { useTranslation } from "../../../i18n";
import { PERMISSIONS } from "../../../routes/routes";
import { useBenchMode } from "../../../theme/BenchModeContext";
import { NewSampleDialog } from "../dialogs/NewSampleDialog";
import type { CreatedSampleRef, SampleRecord } from "../types/receivingTypes";
import { formatUtcDateTime, isValidPositiveSampleId } from "./pilotHelpers";
import { PilotRegister, type PilotOpenerControl } from "./PilotRegister";
import { PilotSampleSummary } from "./PilotSampleSummary";
import { usePilotRegisterData } from "./usePilotRegisterData";

interface PendingRestore {
  sampleId: number | null;
  referenceNumber: string | null;
  control: PilotOpenerControl | null;
  triggerEl: HTMLElement | null;
  scrollY: number | null;
}

export function ReceivingPilotPage() {
  const theme = useTheme();
  const { t } = useTranslation("receiving");
  const { permissions } = useAuth();
  const { benchMode } = useBenchMode();
  const isBench = benchMode || Boolean(theme.custom?.bench);
  const minTarget = isBench ? 48 : 24;

  const canReceive = permissions.includes(PERMISSIONS.SAMPLES_RECEIVE);
  const canReceiveOwnLab = permissions.includes(PERMISSIONS.SAMPLES_RECEIVE_OWN_LAB);
  const canReceiveAny = canReceive || canReceiveOwnLab;

  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawSampleId = searchParams.get("sample");
  const summaryOpen = rawSampleId !== null;
  const parsedSampleId = isValidPositiveSampleId(rawSampleId);

  const {
    samples,
    sections,
    sectionMap,
    failedCategories,
    sectionsFailed,
    allCategoriesFailed,
    refreshFailed,
    lastLoadedAtUtc,
    loading,
    reload
  } = usePilotRegisterData();

  const [newSampleOpen, setNewSampleOpen] = useState(false);
  const [notification, setNotification] = useState<{ text: ReactNode; severity: "success" | "error" } | null>(null);
  const [statusAnnouncement, setStatusAnnouncement] = useState<string>("");
  const [restoreVersion, setRestoreVersion] = useState(0);
  const [dialogExited, setDialogExited] = useState(false);
  const postCreatePrint = usePostCreateLabelPrint();

  const openedInAppRef = useRef(false);
  const wasOpenRef = useRef(false);
  const lastActiveSampleRef = useRef<PendingRestore>({
    sampleId: null,
    referenceNumber: null,
    control: null,
    triggerEl: null,
    scrollY: null
  });
  const pendingRestoreRef = useRef<PendingRestore | null>(null);
  const headingContainerRef = useRef<HTMLDivElement | null>(null);

  // Always track the ID of the sample currently open (handles Forward, reload, deep link, URL switch).
  useEffect(() => {
    if (!summaryOpen) return;
    wasOpenRef.current = true;
    setDialogExited(false);
    if (parsedSampleId !== null) {
      const prev = lastActiveSampleRef.current;
      if (prev.sampleId !== parsedSampleId) {
        lastActiveSampleRef.current = {
          sampleId: parsedSampleId,
          referenceNumber: null,
          control: null,
          triggerEl: null,
          scrollY: null
        };
      }
    } else {
      lastActiveSampleRef.current = {
        sampleId: null,
        referenceNumber: null,
        control: null,
        triggerEl: null,
        scrollY: null
      };
    }
  }, [summaryOpen, parsedSampleId]);

  const failedSources = useMemo(() => {
    if (allCategoriesFailed || refreshFailed) return [];
    const list: string[] = [];
    for (const cat of failedCategories) {
      list.push(t(`pilot.categories.${cat}`));
    }
    if (sectionsFailed) {
      list.push(t("pilot.sources.laboratories"));
    }
    return list;
  }, [allCategoriesFailed, refreshFailed, failedCategories, sectionsFailed, t]);

  const handleOpenSample = useCallback(
    (sample: SampleRecord, triggerEl: HTMLElement | null, control: PilotOpenerControl) => {
      setStatusAnnouncement("");
      openedInAppRef.current = true;
      lastActiveSampleRef.current = {
        sampleId: sample.sampleId,
        referenceNumber: sample.referenceNumber,
        control,
        triggerEl,
        scrollY: typeof window !== "undefined" ? window.scrollY : 0
      };
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set("sample", String(sample.sampleId));
        return next;
      });
    },
    [setSearchParams]
  );

  const handleCloseSummary = useCallback(() => {
    if (openedInAppRef.current) {
      openedInAppRef.current = false;
      navigate(-1);
      return;
    }
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("sample");
        return next;
      },
      { replace: true }
    );
  }, [navigate, setSearchParams]);

  // Capture the sample actually closed as soon as summaryOpen transitions to false
  // (covers Close, Escape, Back, and URL navigation).
  useEffect(() => {
    if (summaryOpen) return;
    if (!wasOpenRef.current) return;
    wasOpenRef.current = false;
    openedInAppRef.current = false;
    pendingRestoreRef.current = { ...lastActiveSampleRef.current };
    setRestoreVersion((v) => v + 1);
  }, [summaryOpen]);

  const handleDialogExited = useCallback(() => {
    setDialogExited(true);
  }, []);

  // Run focus & scroll restoration strictly after the dialog's exit transition
  // AND once the register is no longer loading.
  useEffect(() => {
    if (summaryOpen || !dialogExited) return;
    const pending = pendingRestoreRef.current;
    if (!pending) return;

    // Wait until the register finishes loading before deciding whether a row is present.
    if (loading) return;
    // If initial load failed completely there is no register table to restore into.
    if (samples === null && !allCategoriesFailed) return;

    pendingRestoreRef.current = null;

    const focusHeading = () => {
      const heading = headingContainerRef.current?.querySelector("h2") as HTMLElement | null;
      if (heading) {
        heading.setAttribute("tabindex", "-1");
        heading.focus();
      }
    };

    if (pending.sampleId !== null && samples !== null) {
      const refSel = `[data-pilot-open-btn="${pending.sampleId}"]`;
      const openSel = `[data-pilot-row-action="${pending.sampleId}"]`;
      const primary = pending.control === "ref" ? refSel : openSel;
      const secondary = pending.control === "ref" ? openSel : refSel;

      const connectedTrigger = pending.triggerEl && pending.triggerEl.isConnected ? pending.triggerEl : null;
      const target =
        connectedTrigger ??
        document.querySelector<HTMLElement>(primary) ??
        document.querySelector<HTMLElement>(secondary);

      if (target) {
        setStatusAnnouncement("");
        target.focus();
        if (pending.scrollY !== null && typeof window !== "undefined" && typeof window.scrollTo === "function") {
          window.scrollTo({ top: pending.scrollY });
        }
        return;
      }

      const matchedSample = samples.find((s) => s.sampleId === pending.sampleId);
      const refLabel = matchedSample?.referenceNumber ?? pending.referenceNumber ?? `#${pending.sampleId}`;
      setStatusAnnouncement(
        matchedSample
          ? t("pilot.return.rowFiltered", { reference: refLabel })
          : t("pilot.return.rowGone", { reference: refLabel })
      );
      focusHeading();
      return;
    }

    if (pending.sampleId === null) {
      focusHeading();
    }
  }, [summaryOpen, dialogExited, loading, samples, allCategoriesFailed, restoreVersion, t]);

  const handleReceiveSuccess = (created: CreatedSampleRef[]) => {
    const count = created.length;
    setNotification({
      text: (
        <Trans
          i18nKey="toast.received"
          ns="receiving"
          count={count}
          values={{ count }}
          components={{ ltr: <Ltr>{null}</Ltr> }}
        />
      ),
      severity: "success"
    });
    reload();
    postCreatePrint.offerPrint(
      created.map((sample) => ({
        entityType: "Sample",
        entityId: sample.id,
        code: sample.referenceNumber,
        displayName: "Sample"
      }))
    );
  };

  return (
    <LabPage
      title={t("pilot.page.title")}
      subtitle={t("pilot.page.subtitle")}
      actions={
        <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", alignItems: "center" }}>
          <Button
            component={RouterLink}
            to="/receiving"
            variant="text"
            sx={{ minHeight: minTarget, fontWeight: 600, textTransform: "none" }}
          >
            {t("pilot.page.currentLayout")}
          </Button>
          <Button
            type="button"
            variant="outlined"
            onClick={reload}
            startIcon={<RefreshIcon />}
            sx={{ minHeight: minTarget, fontWeight: 600 }}
          >
            {t("pilot.page.refresh")}
          </Button>
          {canReceiveAny && (
            <Button
              type="button"
              variant="contained"
              onClick={() => setNewSampleOpen(true)}
              startIcon={<AddIcon />}
              sx={{ minHeight: minTarget, fontWeight: 700 }}
            >
              {t("pilot.page.receive")}
            </Button>
          )}
        </Box>
      }
    >
      {/* Always-mounted live region for row-gone / filtered announcements */}
      <Box
        role="status"
        aria-live="polite"
        sx={
          statusAnnouncement
            ? undefined
            : {
                position: "absolute",
                width: 1,
                height: 1,
                overflow: "hidden",
                clip: "rect(0 0 0 0)",
                whiteSpace: "nowrap"
              }
        }
      >
        {statusAnnouncement && (
          <Alert severity="info" onClose={() => setStatusAnnouncement("")}>
            {statusAnnouncement}
          </Alert>
        )}
      </Box>

      {refreshFailed && (
        <LoadErrorAlert
          message={t("pilot.errors.refreshFailed", {
            time: formatUtcDateTime(lastLoadedAtUtc, true)
          })}
          onRetry={reload}
        />
      )}

      {!allCategoriesFailed && !refreshFailed && failedSources.length > 0 && (
        <PartialOutageBanner sources={failedSources} onRetry={reload} />
      )}

      {allCategoriesFailed && (
        <LoadErrorAlert message={t("pilot.errors.loadAllFailed")} onRetry={reload} />
      )}

      {samples === null && !allCategoriesFailed ? (
        <Box role="status" aria-live="polite">
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {t("pilot.page.loading")}
          </Typography>
          <WorkspaceSkeleton tiles={0} rows={6} />
        </Box>
      ) : (
        samples !== null && (
          <PilotRegister
            samples={samples}
            sections={sections}
            sectionMap={sectionMap}
            loading={loading}
            hasFailedCategories={failedCategories.length > 0}
            onOpenSample={handleOpenSample}
            headingContainerRef={headingContainerRef}
          />
        )
      )}

      <PilotSampleSummary
        open={summaryOpen}
        rawSampleId={rawSampleId}
        sectionMap={sectionMap}
        onClose={handleCloseSummary}
        onExited={handleDialogExited}
      />

      {canReceiveAny && (
        <NewSampleDialog
          open={newSampleOpen}
          onClose={() => setNewSampleOpen(false)}
          onSuccess={handleReceiveSuccess}
          allowedCategories={["product", "rm", "pm"]}
          labMode={{ kind: "choose" }}
        />
      )}

      <PrintLabelsDialog
        open={postCreatePrint.dialogOpen}
        targets={postCreatePrint.targets}
        onClose={postCreatePrint.closeDialog}
      />

      <Snackbar
        open={Boolean(notification)}
        autoHideDuration={5000}
        onClose={() => setNotification(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
      >
        {notification ? (
          <Alert severity={notification.severity} onClose={() => setNotification(null)} sx={{ borderRadius: 1.5 }}>
            {notification.text}
          </Alert>
        ) : undefined}
      </Snackbar>
    </LabPage>
  );
}
