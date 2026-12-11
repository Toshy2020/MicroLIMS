import { useEffect, useId, useRef, useState } from "react";
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Paper, Skeleton, Stack, TextField, Typography
} from "@mui/material";
import { Link } from "react-router-dom";
import { EmptyState } from "../../../components/lab";
import { Ltr } from "../../../components/Ltr";
import { SectionTitle } from "../../../components/SectionTitle";
import { useTranslation } from "../../../i18n";
import { APP_ROUTES } from "../../../routes/routes";
import { evidencePhotoService } from "../../../services/evidencePhotoService";
import {
  REVIEW_EXCEPTION_COMMENT_MAX,
  type ReviewExceptionItemDto
} from "../../../services/reviewExceptionService";
import { monospaceFontFamily } from "../../../theme/palette";
import { formatDateTimeWithTimeZone } from "../../../utils/formatDate";
import { groupExceptions } from "./groupExceptions";
import type { ReviewExceptionsState } from "./useReviewExceptions";

export interface FocusRequest {
  key: string;
  nonce: number;
}

interface Props {
  state: ReviewExceptionsState;
  // Items the server refused at signing because they were not yet seen: shown with a text marker, not only colour.
  highlightKeys: ReadonlySet<string>;
  // How many items the server named at signing; the notice stays until none of them is left.
  refusedCount: number | null;
  focusRequest: FocusRequest | null;
}

function humanize(value: string): string {
  return value.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());
}

// "<kind>:<id>" as the server wrote it. Only a photo (its image) and an OOS investigation (its page) can be opened.
function EvidenceReference({ evidenceRef }: { evidenceRef: string }) {
  const { t } = useTranslation("testingWorkspace");
  const [failed, setFailed] = useState(false);
  const separator = evidenceRef.indexOf(":");
  const kind = separator < 0 ? evidenceRef : evidenceRef.slice(0, separator);
  const id = separator < 0 ? "" : evidenceRef.slice(separator + 1);
  const label = t(`reviewExceptions.evidence.${kind}`, { defaultValue: humanize(kind) });

  const openPhoto = async () => {
    setFailed(false);
    try {
      const blob = await evidencePhotoService.fetchDisplayBlob(Number(id));
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener");
    } catch {
      setFailed(true);
    }
  };

  return (
    <Typography variant="body2" component="div" sx={{ display: "flex", gap: 1, alignItems: "center", flexWrap: "wrap" }}>
      <span>{t("reviewExceptions.evidence.label")}:</span>
      {kind === "evidencePhoto" && /^\d+$/.test(id) ? (
        <Button size="small" variant="text" onClick={() => void openPhoto()}>
          {t("reviewExceptions.evidence.viewPhoto", { id })}
        </Button>
      ) : kind === "oosInvestigation" ? (
        <Link to={APP_ROUTES.OOS_TRACKING}>{label} <Ltr>{id}</Ltr></Link>
      ) : (
        <span>{label} <Ltr>{id}</Ltr></span>
      )}
      {failed && <Typography role="alert" variant="caption" color="error">{t("reviewExceptions.evidence.openFailed")}</Typography>}
    </Typography>
  );
}

function ExceptionRow({
  item, state, highlighted, focusNonce
}: {
  item: ReviewExceptionItemDto;
  state: ReviewExceptionsState;
  highlighted: boolean;
  // Set when the reviewer's focus is to move to this item (the number changes for each request).
  focusNonce: number | null;
}) {
  const { t } = useTranslation("testingWorkspace");
  const inFlight = state.pending.has(item.key);
  const checkboxRef = useRef<HTMLInputElement | null>(null);
  const commentId = useId();
  const kindLabel = t(`reviewExceptions.kind.${item.kind}`, { defaultValue: humanize(item.kind) });
  const draft = state.drafts[item.key];
  const commentValue = draft ?? item.comment ?? "";
  const commentChanged = commentValue.trim() !== (item.comment ?? "").trim();

  useEffect(() => {
    if (focusNonce == null) return;
    const frame = requestAnimationFrame(() => checkboxRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [focusNonce]);

  return (
    <Paper
      component="li"
      variant="outlined"
      data-testid={`review-exception-${item.key}`}
      sx={(theme) => ({
        p: 1.5,
        listStyle: "none",
        borderColor: highlighted ? theme.custom.status.detected.border : "divider",
        borderWidth: highlighted ? 2 : 1,
        bgcolor: highlighted ? theme.custom.status.detected.bg : "background.paper"
      })}
    >
      <Stack direction="row" spacing={1.5} sx={{ alignItems: "flex-start" }}>
        <Box sx={{ display: "flex", alignItems: "center", flexShrink: 0, minHeight: 40 }}>
          <Checkbox
            checked={item.seen}
            disabled={inFlight}
            onChange={(event) => void state.setSeen(item.key, event.target.checked)}
            slotProps={{
              input: { ref: checkboxRef, "aria-label": t("reviewExceptions.seenAria", { code: item.testCode, kind: kindLabel }) }
            }}
          />
          <Typography component="span" aria-hidden sx={{ fontSize: 13, fontWeight: 600, minWidth: 36 }}>
            {t("reviewExceptions.seen")}
          </Typography>
          {inFlight && (
            <CircularProgress size={16} sx={{ marginInlineStart: 1 }} aria-label={t("reviewExceptions.saving")} role="progressbar" />
          )}
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap" }}>
            <Typography sx={{ fontFamily: monospaceFontFamily, fontWeight: 700, fontSize: 13 }}>
              <Ltr>{item.testCode}</Ltr>
            </Typography>
            <Chip size="small" variant="outlined" label={kindLabel} />
            {highlighted && (
              <Chip
                size="small"
                label={t("reviewExceptions.notYetSeen")}
                sx={(theme) => ({
                  bgcolor: theme.custom.status.detected.bg,
                  color: theme.custom.status.detected.text,
                  border: 1,
                  borderColor: theme.custom.status.detected.border,
                  fontWeight: 700
                })}
              />
            )}
          </Stack>
          <Typography sx={{ fontSize: 14, mt: 0.5, overflowWrap: "anywhere" }}>{item.summary}</Typography>
          {Object.keys(item.details).length > 0 && (
            <Box component="dl" sx={{ m: 0, mt: 0.75, display: "grid", gridTemplateColumns: "max-content 1fr", columnGap: 1.5, rowGap: 0.25 }}>
              {Object.entries(item.details).map(([field, value]) => (
                <Box key={field} sx={{ display: "contents" }}>
                  <Typography component="dt" sx={{ fontSize: 12, color: "text.secondary" }}>
                    {t(`reviewExceptions.detail.${field}`, { defaultValue: humanize(field) })}
                  </Typography>
                  <Typography component="dd" sx={{ fontSize: 12, m: 0, overflowWrap: "anywhere", fontVariantNumeric: "tabular-nums" }}>
                    {field.endsWith("Utc") && !Number.isNaN(Date.parse(value))
                      ? <Ltr>{formatDateTimeWithTimeZone(value)}</Ltr>
                      : value}
                  </Typography>
                </Box>
              ))}
            </Box>
          )}
          {item.evidenceRef && <Box sx={{ mt: 0.75 }}><EvidenceReference evidenceRef={item.evidenceRef} /></Box>}
          <Stack direction="row" spacing={1} sx={{ mt: 1.25, alignItems: "flex-start" }}>
            <TextField
              id={commentId}
              size="small"
              fullWidth
              label={t("reviewExceptions.comment")}
              value={commentValue}
              disabled={inFlight}
              onChange={(event) => state.setDraft(item.key, event.target.value)}
              helperText={t("reviewExceptions.commentCount", { count: commentValue.length, max: REVIEW_EXCEPTION_COMMENT_MAX })}
              slotProps={{
                htmlInput: {
                  maxLength: REVIEW_EXCEPTION_COMMENT_MAX,
                  "aria-label": t("reviewExceptions.commentAria", { code: item.testCode, kind: kindLabel })
                }
              }}
            />
            {item.seen && commentChanged && (
              <Button
                variant="outlined"
                size="small"
                disabled={inFlight}
                onClick={() => void state.saveComment(item.key)}
                sx={{ minHeight: 40, flexShrink: 0 }}
              >
                {t("reviewExceptions.saveComment")}
              </Button>
            )}
          </Stack>
          {item.seen && item.tickedAtUtc && (
            <Typography sx={{ fontSize: 12, color: "text.secondary", mt: 0.5, fontVariantNumeric: "tabular-nums" }}>
              {t("reviewExceptions.seenAt")} <Ltr>{formatDateTimeWithTimeZone(item.tickedAtUtc)}</Ltr>
            </Typography>
          )}
        </Box>
      </Stack>
    </Paper>
  );
}

// The review exceptions of one section: what the reviewer must look at, each with a "Seen" mark. A mark shows
// only after the server has saved it. Which exceptions exist, and which are marked, is the server's answer.
export function ReviewExceptionsPanel({ state, highlightKeys, refusedCount, focusRequest }: Props) {
  const { t } = useTranslation("testingWorkspace");
  const headingId = useId();

  const groups = groupExceptions(state.items);

  return (
    <Paper component="section" aria-labelledby={headingId} sx={{ p: 2.5, border: "1px solid", borderColor: "divider", borderRadius: 2 }}>
      <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
        <Typography id={headingId} component="h2" sx={{ fontWeight: 700, fontSize: 16, color: "primary.main" }}>
          {t("reviewExceptions.title")}
        </Typography>
        {state.status === "ready" && (
          <Typography role="status" aria-live="polite" sx={{ fontSize: 13, fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
            {t("reviewExceptions.counter", { seen: state.seenCount, total: state.items.length })}
          </Typography>
        )}
      </Box>
      <Typography sx={{ fontSize: 12, color: "text.secondary", mt: 0.5 }}>{t("reviewExceptions.intro")}</Typography>

      {refusedCount != null && state.remaining > 0 && (
        <Alert severity="error" role="alert" sx={{ mt: 1.5 }}>
          {t("reviewExceptions.refusedAtSigning", { left: state.remaining })}
        </Alert>
      )}
      {state.actionError && (
        <Alert severity="error" role="alert" onClose={state.dismissActionError} sx={{ mt: 1.5 }}>
          {state.actionError}
        </Alert>
      )}

      {(state.status === "loading" || state.status === "idle") && (
        <Stack spacing={1} sx={{ mt: 1.5 }} aria-busy="true" data-testid="review-exceptions-loading">
          <Skeleton variant="rounded" height={72} />
          <Skeleton variant="rounded" height={72} />
        </Stack>
      )}

      {state.status === "error" && (
        <Alert
          severity="error"
          sx={{ mt: 1.5 }}
          action={<Button color="inherit" size="small" onClick={() => void state.reload()}>{t("reviewExceptions.retry")}</Button>}
        >
          {state.loadError}
        </Alert>
      )}

      {state.status === "ready" && state.items.length === 0 && (
        <EmptyState title={t("reviewExceptions.emptyTitle")} />
      )}

      {state.status === "ready" && groups.map(({ group, items }) => (
        <Box key={group} component="section" aria-label={t(`reviewExceptions.group.${group}`, { defaultValue: humanize(group) })}>
          <SectionTitle>{t(`reviewExceptions.group.${group}`, { defaultValue: humanize(group) })}</SectionTitle>
          <Stack component="ul" spacing={1} sx={{ m: 0, p: 0 }}>
            {items.map((item) => (
              <ExceptionRow
                key={item.key}
                item={item}
                state={state}
                highlighted={highlightKeys.has(item.key) && !item.seen}
                focusNonce={focusRequest?.key === item.key ? focusRequest.nonce : null}
              />
            ))}
          </Stack>
        </Box>
      ))}
    </Paper>
  );
}
