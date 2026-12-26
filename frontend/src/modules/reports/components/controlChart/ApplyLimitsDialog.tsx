import { useEffect, useState } from "react";
import {
  Alert, Box, Button, TextField, Typography
} from "@mui/material";
import { DetailTable, type DetailColumn } from "../../../../components/lab/DetailTable";
import { MetaBadge } from "../../../../components/StatusBadge";
import { FloatingDialog } from "../../../../components/FloatingDialog";
import { useDiscardGuard } from "../../../../hooks/useDiscardGuard";
import { useSignatureMeaning } from "../../../../hooks/useSignatureMeaning";
import { SignatureDialog } from "../../../../components/SignatureDialog";
import { useTranslation } from "../../../../i18n";
import { AppliedLimit, ApplyLimitItem, LimitTarget } from "../../types/controlChartTypes";
import { fmt } from "./SpcCharts";

export interface ApplyCandidate {
  target: LimitTarget;
  subjectName: string;
  proposedAlert: number | null;
  proposedAction: number | null;
  count: number;
  belowMinimumPoints: boolean;
}

interface ApplyLimitsDialogProps {
  open: boolean;
  candidates: ApplyCandidate[];
  basisSummary: string;
  onCancel: () => void;
  onSubmit: (items: ApplyLimitItem[], reason: string, password: string) => Promise<AppliedLimit[]>;
  onApplied: (applied: AppliedLimit[]) => void;
}

interface Draft {
  alert: string;
  action: string;
}

const toText = (v: number | null) => (v == null ? "" : String(v));

// Reviews the trend-derived limits before they replace the configured
// ones. Values can be overridden; the server recomputes the calculation,
// records any difference as an override, and validates every pair - this
// dialog only collects the signer's choice, reason and signature.
export function ApplyLimitsDialog({ open, candidates, basisSummary, onCancel, onSubmit, onApplied }: ApplyLimitsDialogProps) {
  const { t } = useTranslation("reports");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [reason, setReason] = useState("");
  const [signing, setSigning] = useState(false);
  const meaning = useSignatureMeaning(open && signing ? "MasterDataChanged" : null);

  const key = (c: ApplyCandidate) => `${c.target.kind}:${c.target.configurationId}`;

  useEffect(() => {
    if (!open) return;
    setDrafts(Object.fromEntries(candidates.map((c) => [key(c), { alert: toText(c.proposedAlert), action: toText(c.proposedAction) }])));
    setReason("");
  }, [open, candidates]);

  const parsed = candidates.map((c) => {
    const d = drafts[key(c)] ?? { alert: "", action: "" };
    const alert = d.alert.trim() === "" ? NaN : Number(d.alert);
    const action = d.action.trim() === "" ? NaN : Number(d.action);
    return { c, d, alert, action, valid: Number.isFinite(alert) && Number.isFinite(action) };
  });
  const allValid = parsed.length > 0 && parsed.every((p) => p.valid);
  const anyBelowMinimum = candidates.some((c) => c.belowMinimumPoints);

  const items: ApplyLimitItem[] = parsed.filter((p) => p.valid).map((p) => ({
    kind: p.c.target.kind,
    configurationId: p.c.target.configurationId,
    version: p.c.target.version,
    subjectName: p.c.subjectName,
    alertLimit: p.alert,
    actionLimit: p.action
  }));

  const setDraft = (k: string, patch: Partial<Draft>) =>
    setDrafts((prev) => ({ ...prev, [k]: { ...(prev[k] ?? { alert: "", action: "" }), ...patch } }));

  const isDirty = open && !signing && (
    reason !== "" ||
    candidates.some((c) => {
      const d = drafts[key(c)];
      if (!d) return false;
      return d.alert !== toText(c.proposedAlert) || d.action !== toText(c.proposedAction);
    })
  );
  const closeDialog = () => {
    setSigning(false);
    setReason("");
    onCancel();
  };
  const discardGuard = useDiscardGuard(isDirty, closeDialog);

  return (
    <>
      <FloatingDialog
        open={open && !signing}
        title={t("controlChart.applyLimits.title")}
        onClose={discardGuard.requestClose}
        maxWidth="lg"
        actions={
          <>
            <Button onClick={discardGuard.requestClose}>{t("controlChart.applyLimits.cancel")}</Button>
            <Button variant="contained" disabled={!allValid || !reason.trim()} onClick={() => setSigning(true)}>
              {t("controlChart.applyLimits.signAndApply", { count: items.length })}
            </Button>
          </>
        }
      >
        <Typography sx={{ fontSize: 13, color: "text.secondary", mb: 1.5 }}>
          {t("controlChart.applyLimits.basis", { basisSummary })}
        </Typography>
        {anyBelowMinimum && (
          <Alert severity="warning" sx={{ mb: 1.5 }}>
            {t("controlChart.applyLimits.belowMinimumWarning")}
          </Alert>
        )}
        <DetailTable
          label={t("controlChart.applyLimits.title")}
          rows={parsed}
          getRowId={(p) => key(p.c)}
          columns={[
            {
              key: "location",
              label: t("controlChart.applyLimits.location"),
              rowHeader: true,
              render: ({ c }) => (
                <Box>
                  <Typography sx={{ fontSize: 13, fontWeight: 600 }}>{c.subjectName}</Typography>
                  {c.target.detail && <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{c.target.detail}</Typography>}
                </Box>
              )
            },
            { key: "configuration", label: t("controlChart.applyLimits.configuration"), render: ({ c }) => c.target.testType ?? c.target.testCode },
            {
              key: "n",
              label: "n",
              numeric: true,
              render: ({ c }) => (
                <Box component="span" sx={{ color: c.belowMinimumPoints ? "error.main" : undefined, fontWeight: c.belowMinimumPoints ? 700 : undefined }}>
                  {c.count}
                </Box>
              )
            },
            { key: "current", label: t("controlChart.applyLimits.currentAlertAction"), numeric: true, render: ({ c }) => `${c.target.alertLimit || "—"} / ${c.target.actionLimit || "—"}` },
            { key: "calculated", label: t("controlChart.applyLimits.calculatedAlertAction"), numeric: true, render: ({ c }) => `${fmt(c.proposedAlert)} / ${fmt(c.proposedAction)}` },
            {
              key: "newAlert",
              label: t("controlChart.applyLimits.newAlert"),
              numeric: true,
              render: ({ c, d }) => (
                <TextField size="small" value={d.alert} onChange={(e) => setDraft(key(c), { alert: e.target.value })}
                  slotProps={{ htmlInput: { inputMode: "decimal", "aria-label": t("controlChart.applyLimits.newAlertAria", { subject: c.subjectName }), style: { textAlign: "right", width: 64 } } }} />
              )
            },
            {
              key: "newAction",
              label: t("controlChart.applyLimits.newAction"),
              numeric: true,
              render: ({ c, d, alert, action }) => {
                const overridden =
                  (Number.isFinite(alert) && alert !== c.proposedAlert) || (Number.isFinite(action) && action !== c.proposedAction);
                return (
                  <Box sx={{ display: "inline-flex", alignItems: "center", gap: 1 }}>
                    <TextField size="small" value={d.action} onChange={(e) => setDraft(key(c), { action: e.target.value })}
                      slotProps={{ htmlInput: { inputMode: "decimal", "aria-label": t("controlChart.applyLimits.newActionAria", { subject: c.subjectName }), style: { textAlign: "right", width: 64 } } }} />
                    {overridden && <MetaBadge label={t("controlChart.applyLimits.override")} />}
                  </Box>
                );
              }
            },
            { key: "spec", label: t("controlChart.applyLimits.specification"), numeric: true, render: ({ c }) => `${c.target.specLimit || "—"} ${c.target.unit}` }
          ] satisfies DetailColumn<typeof parsed[number]>[]}
        />
        <TextField
          label={t("controlChart.applyLimits.reasonLabel")}
          required
          fullWidth
          multiline
          minRows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={t("controlChart.applyLimits.reasonPlaceholder")}
          sx={{ mt: 2 }}
        />
      </FloatingDialog>
      {discardGuard.confirmation}

      <SignatureDialog
        open={open && signing}
        stepName={t("controlChart.applyLimits.title")}
        confirmLabel={t("controlChart.applyLimits.signAndApply", { count: items.length })}
        meaningStatement={meaning.text ?? ""}
        details={{
          facts: (() => {
            const single = items.length === 1 ? parsed.find((p) => p.valid) : undefined;
            return [
              { label: t("controlChart.applyLimits.configurationsLabel"), value: String(items.length) },
              ...(single
                ? [
                    { label: t("controlChart.applyLimits.location"), value: single.c.subjectName },
                    {
                      label: t("controlChart.applyLimits.alertLimitChange"),
                      value: `${single.c.target.alertLimit || "—"} → ${items[0].alertLimit}`
                    },
                    {
                      label: t("controlChart.applyLimits.actionLimitChange"),
                      value: `${single.c.target.actionLimit || "—"} → ${items[0].actionLimit}`
                    }
                  ]
                : [])
            ];
          })(),
          ...(reason.trim() ? { reason: { label: t("controlChart.applyLimits.reasonLabel"), value: reason.trim() } } : {}),
          warning: anyBelowMinimum ? t("controlChart.applyLimits.belowMinimumWarning") : undefined
        }}
        onCancel={() => setSigning(false)}
        onConfirm={async (password) => {
          const applied = await onSubmit(items, reason.trim(), password);
          setSigning(false);
          onApplied(applied);
        }}
      />
    </>
  );
}
