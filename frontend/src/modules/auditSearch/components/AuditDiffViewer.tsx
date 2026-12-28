import { Box, Typography, Chip, Tooltip, useTheme } from "@mui/material";
import ArrowForwardIcon from "@mui/icons-material/ArrowForward";
import { computeAuditDiff } from "../utils/auditDiffUtils";
import { clickable } from "../../../utils/clickable";
import { useTranslation } from "../../../i18n";

interface Props {
  action: string;
  previousValue: string | null;
  newValue: string | null;
  entityName?: string;
  compact?: boolean;
  maxCompactItems?: number;
  onViewAll?: () => void;
}

export function AuditDiffViewer({
  action,
  previousValue,
  newValue,
  entityName,
  compact = false,
  maxCompactItems = 2,
  onViewAll
}: Props) {
  const theme = useTheme();
  const { t } = useTranslation("auditSearch");
  const { kind, changes, empty, skippedKeys } = computeAuditDiff(action, previousValue, newValue, entityName, t);
  const emptyText = empty === null ? null : (
    <Typography sx={{ fontSize: 12, color: "text.secondary", fontStyle: "italic" }}>
      {empty === "noValues"
        ? t("diff.noValues")
        : empty === "bookkeeping"
          ? t("diff.bookkeepingOnly", { fields: skippedKeys.join(", ") })
          : t("diff.noChanges")}
    </Typography>
  );

  if (kind === "created") {
    if (compact) {
      const displayProps = changes.slice(0, 2).map((c) => `${c.label}: ${c.newDisplay}`).join(" · ");
      return (
        <Box sx={{ display: "flex", flexDirection: "column", gap: 0.25 }}>
          <Box sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
            <Chip
              label={t("diff.created")}
              size="small"
              sx={{
                fontSize: 12,
                fontWeight: 700,
                height: 20,
                bgcolor: theme.custom.status.notDetected.bg,
                color: theme.custom.status.notDetected.text,
                border: "1px solid",
                borderColor: theme.custom.status.notDetected.border
              }}
            />
            <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
              {t("diff.initialCreated")}
            </Typography>
          </Box>
          {emptyText}
          {displayProps && (
            <Typography sx={{ fontSize: 12, color: "text.primary", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 300 }}>
              {displayProps}
            </Typography>
          )}
        </Box>
      );
    }

    return (
      <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 0.5 }}>
          <Chip
            label={t("diff.newRecordCreated")}
            size="small"
            sx={{
              fontSize: 12,
              fontWeight: 700,
              bgcolor: theme.custom.status.notDetected.bg,
              color: theme.custom.status.notDetected.text,
              border: "1px solid",
              borderColor: theme.custom.status.notDetected.border
            }}
          />
        </Box>
        {emptyText}
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)" }, gap: 1 }}>
          {changes.map((c) => (
            <Box key={c.key} sx={{ p: 1, bgcolor: "background.default", borderRadius: 1, border: "1px solid", borderColor: "divider" }}>
              <Typography sx={{ fontSize: 12, color: "text.secondary", fontWeight: 600 }}>
                {c.label}
              </Typography>
              <Typography sx={{ fontSize: 12, fontWeight: 500, color: "text.primary" }}>
                {c.newDisplay}
              </Typography>
            </Box>
          ))}
        </Box>
      </Box>
    );
  }

  const deletedChip = (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
      <Chip
        label={t("diff.deleted")}
        size="small"
        sx={{
          fontSize: 12,
          fontWeight: 700,
          height: 20,
          bgcolor: theme.custom.status.detected.bg,
          color: theme.custom.status.detected.text,
          border: "1px solid",
          borderColor: theme.custom.status.detected.border
        }}
      />
      <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
        {t("diff.deletedNote")}
      </Typography>
    </Box>
  );

  if (kind === "deleted") {
    if (compact) return <Box>{deletedChip}{emptyText}</Box>;
  }

  if (empty !== null && kind !== "deleted") return emptyText;

  if (compact) {
    const visibleChanges = changes.slice(0, maxCompactItems);
    const extraCount = changes.length - maxCompactItems;

    return (
      <Box sx={{ display: "flex", flexDirection: "column", gap: 0.5 }}>
        {visibleChanges.map((c) => (
          <Box key={c.key} sx={{ display: "flex", alignItems: "center", gap: 0.75, fontSize: 12 }}>
            <Typography component="span" sx={{ fontSize: 12, fontWeight: 600, color: "text.secondary", minWidth: 80, flexShrink: 0 }}>
              {c.label}
            </Typography>
            {c.hidden ? (
              <Typography component="span" sx={{ fontSize: 12, fontStyle: "italic" }}>{t("diff.hiddenValue")}</Typography>
            ) : (
            <Box sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              <Typography
                component="span"
                sx={{
                  fontSize: 12,
                  color: theme.custom.status.detected.text,
                  bgcolor: theme.custom.status.detected.bg,
                  px: 0.5,
                  py: 0.1,
                  borderRadius: 0.5,
                  maxWidth: 120,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap"
                }}
                title={c.oldDisplay}
              >
                {c.oldDisplay}
              </Typography>
              <ArrowForwardIcon sx={{ fontSize: 11, color: "text.secondary", flexShrink: 0 }} />
              <Typography
                component="span"
                sx={{
                  fontSize: 12,
                  color: theme.custom.status.notDetected.text,
                  bgcolor: theme.custom.status.notDetected.bg,
                  px: 0.5,
                  py: 0.1,
                  borderRadius: 0.5,
                  fontWeight: 600,
                  maxWidth: 140,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap"
                }}
                title={c.newDisplay}
              >
                {c.newDisplay}
              </Typography>
            </Box>
            )}
          </Box>
        ))}

        {extraCount > 0 && (
          <Box sx={{ mt: 0.25 }}>
            <Tooltip title={t("diff.clickRow")}>
              <Typography
                component="span"
                onClick={(e) => {
                  e.stopPropagation();
                  onViewAll?.();
                }}
                sx={{
                  fontSize: 12,
                  fontWeight: 600,
                  color: "primary.main",
                  cursor: "pointer",
                  "&:hover": { textDecoration: "underline" }
                }}
                {...clickable(() => onViewAll?.())}
              >
                {t("diff.moreFields", { count: extraCount })}
              </Typography>
            </Tooltip>
          </Box>
        )}
      </Box>
    );
  }

  // Full detailed diff table
  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
      {kind === "deleted" && deletedChip}
      {kind === "deleted" && emptyText}
      {changes.map((c) => (
        <Box
          key={c.key}
          sx={{
            p: 1.5,
            border: "1px solid",
            borderColor: "divider",
            borderRadius: 1.5,
            bgcolor: "background.paper"
          }}
        >
          <Typography sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary", textTransform: "uppercase", mb: 0.5 }}>
            {c.label} {c.key && <Typography component="span" sx={{ fontSize: 12, color: "text.disabled", fontFamily: "monospace" }}>({c.key})</Typography>}
          </Typography>
          {c.hidden ? (
            <Typography sx={{ fontSize: 12, fontStyle: "italic" }}>{t("diff.hiddenValue")}</Typography>
          ) : (
          <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, flexWrap: "wrap" }}>
            <Box sx={{ flex: 1, minWidth: 120, p: 1, bgcolor: theme.custom.status.detected.bg, border: "1px solid", borderColor: theme.custom.status.detected.border, borderRadius: 1 }}>
              <Typography sx={{ fontSize: 12, color: theme.custom.status.detected.text, fontWeight: 700 }}>{t("diff.previousValue")}</Typography>
              <Typography sx={{ fontSize: 12, color: theme.custom.status.detected.text, wordBreak: "break-word" }}>
                {c.oldDisplay}
              </Typography>
            </Box>
            <ArrowForwardIcon sx={{ color: "text.secondary", fontSize: 16 }} />
            <Box sx={{ flex: 1, minWidth: 120, p: 1, bgcolor: theme.custom.status.notDetected.bg, border: "1px solid", borderColor: theme.custom.status.notDetected.border, borderRadius: 1 }}>
              <Typography sx={{ fontSize: 12, color: theme.custom.status.notDetected.text, fontWeight: 700 }}>{t("diff.newValue")}</Typography>
              <Typography sx={{ fontSize: 12, color: theme.custom.status.notDetected.text, fontWeight: 600, wordBreak: "break-word" }}>
                {c.newDisplay}
              </Typography>
            </Box>
          </Box>
          )}
        </Box>
      ))}
    </Box>
  );
}
