import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Card,
  CardContent,
  FormControlLabel,
  Stack,
  Switch,
  Typography
} from "@mui/material";
import { useTranslation } from "react-i18next";
import {
  evidencePhotoService,
  type MediaEvaluationPhotoSettingItem,
  type MediaEvaluationType
} from "../../../../services/evidencePhotoService";
import { LoadErrorAlert } from "../../../../components/LoadErrorAlert";
import { getErrorMessage } from "../../../../utils/errorMessage";

const EVALUATION_TYPES: MediaEvaluationType[] = [
  "GrowthPromotion",
  "IndicationInhibition",
  "EnrichmentCharacteristics"
];

interface SectionGroup {
  sectionId: number;
  sectionName: string;
  items: Partial<Record<MediaEvaluationType, MediaEvaluationPhotoSettingItem>>;
}

export function MediaEvaluationPhotoSettingsCard({
  isManager
}: {
  isManager: boolean;
}) {
  const { t } = useTranslation("labConfig");
  const [settings, setSettings] = useState<MediaEvaluationPhotoSettingItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [savingKeys, setSavingKeys] = useState<ReadonlySet<string>>(new Set());
  const [feedback, setFeedback] = useState<{ text: string; severity: "success" | "error" } | null>(null);

  useEffect(() => {
    const ac = new AbortController();
    setLoadFailed(null);
    evidencePhotoService
      .getMediaEvaluationPhotoSettings(undefined, ac.signal)
      .then((rows) => {
        if (!ac.signal.aborted) {
          setSettings(rows);
          setLoaded(true);
        }
      })
      .catch((err: unknown) => {
        if (!ac.signal.aborted) {
          setLoadFailed(getErrorMessage(err, t("media.evaluationPhotoSettings.loadError")));
        }
      });
    return () => ac.abort();
  }, [t, attempt]);

  const groups = useMemo<SectionGroup[]>(() => {
    const bySection = new Map<number, SectionGroup>();
    for (const row of settings) {
      let group = bySection.get(row.sectionId);
      if (!group) {
        group = { sectionId: row.sectionId, sectionName: row.sectionName, items: {} };
        bySection.set(row.sectionId, group);
      }
      group.items[row.evaluationType] = row;
    }
    return Array.from(bySection.values()).sort((a, b) =>
      a.sectionName.localeCompare(b.sectionName)
    );
  }, [settings]);

  const handleToggle = async (
    group: SectionGroup,
    evaluationType: MediaEvaluationType,
    nextRequired: boolean
  ) => {
    if (!isManager) return;
    const key = `${group.sectionId}:${evaluationType}`;
    const existing = group.items[evaluationType];
    setSavingKeys((previous) => new Set(previous).add(key));
    setFeedback(null);
    try {
      const updated = await evidencePhotoService.updateMediaEvaluationPhotoSetting(
        {
          sectionId: group.sectionId,
          evaluationType,
          photoRequired: nextRequired
        },
        existing?.version ?? undefined
      );
      setSettings((prev) => {
        const idx = prev.findIndex(
          (item) =>
            item.sectionId === updated.sectionId &&
            item.evaluationType === updated.evaluationType
        );
        if (idx >= 0) {
          return prev.map((item, i) => (i === idx ? updated : item));
        }
        return [...prev, updated];
      });
      setFeedback({
        text: t("media.evaluationPhotoSettings.saved", {
          section: group.sectionName,
          evaluationType: t(`media.evaluationPhotoSettings.evaluationTypes.${evaluationType}`)
        }),
        severity: "success"
      });
    } catch (err: unknown) {
      const message = getErrorMessage(err, t("media.evaluationPhotoSettings.saveError"));
      setFeedback({ text: message, severity: "error" });
    } finally {
      setSavingKeys((previous) => {
        const next = new Set(previous);
        next.delete(key);
        return next;
      });
    }
  };

  return (
    <Card variant="outlined" sx={{ mt: 3 }}>
      <CardContent>
        <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
          {t("media.evaluationPhotoSettings.title")}
        </Typography>
        <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.5, mb: 1.5 }}>
          {t("media.evaluationPhotoSettings.subtitle")}
        </Typography>
        {!isManager && (
          <Typography variant="caption" sx={{ color: "text.secondary", display: "block", mb: 1.5 }}>
            {t("media.evaluationPhotoSettings.readOnlyHint")}
          </Typography>
        )}

        {feedback && (
          <Alert
            severity={feedback.severity}
            onClose={() => setFeedback(null)}
            sx={{ mb: 1.5 }}
            role={feedback.severity === "error" ? "alert" : undefined}
          >
            {feedback.text}
          </Alert>
        )}

        {loadFailed && <LoadErrorAlert message={loadFailed} onRetry={() => setAttempt((n) => n + 1)} />}

        {loaded && groups.length === 0 ? (
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            {t("media.evaluationPhotoSettings.empty")}
          </Typography>
        ) : (
          <Stack spacing={1.5}>
            {groups.map((group) => (
              <Card
                variant="outlined"
                component="section"
                aria-label={group.sectionName}
                key={group.sectionId}
                sx={{
                  display: "flex",
                  flexDirection: { xs: "column", md: "row" },
                  alignItems: { xs: "flex-start", md: "center" },
                  justifyContent: "space-between",
                  gap: 1.5,
                  p: 1.5
                }}
              >
                <Typography variant="body2" sx={{ fontWeight: 700, minWidth: 180 }}>
                  {group.sectionName}
                </Typography>
                <Stack direction="row" spacing={2} useFlexGap sx={{ flexWrap: "wrap" }}>
                  {EVALUATION_TYPES.map((evaluationType) => {
                    const row = group.items[evaluationType];
                    const checked = Boolean(row?.photoRequired);
                    const key = `${group.sectionId}:${evaluationType}`;
                    const typeLabel = t(
                      `media.evaluationPhotoSettings.evaluationTypes.${evaluationType}`
                    );
                    return (
                      <FormControlLabel
                        key={evaluationType}
                        control={
                          <Switch
                            size="small"
                            checked={checked}
                            disabled={!isManager || savingKeys.has(key)}
                            onChange={(_e, value) => handleToggle(group, evaluationType, value)}
                            slotProps={{ input: {
                              "aria-label": `${group.sectionName} — ${typeLabel}`
                            } }}
                          />
                        }
                        label={typeLabel}
                      />
                    );
                  })}
                </Stack>
              </Card>
            ))}
          </Stack>
        )}
      </CardContent>
    </Card>
  );
}
