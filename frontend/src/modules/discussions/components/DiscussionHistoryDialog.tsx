import { useEffect, useState } from "react";
import { Trans } from "react-i18next";
import { Button, Box, Typography, CircularProgress, Paper } from "@mui/material";
import { discussionService } from "../services/discussionService";
import { DiscussionVersion } from "../types/discussionTypes";
import { DiscussionCategoryBadge } from "./DiscussionCategoryBadge";
import { MetaBadge } from "../../../components/StatusBadge";
import { FloatingDialog } from "../../../components/FloatingDialog";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { formatDateTimeWithTimeZone } from "../../../utils/formatDate";
import { useTranslation } from "../../../i18n";

interface Props {
  open: boolean;
  postId: number;
  postTitle: string;
  onClose: () => void;
}

export function DiscussionHistoryDialog({ open, postId, postTitle, onClose }: Props) {
  const { t } = useTranslation("discussions");
  const [history, setHistory] = useState<DiscussionVersion[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  // A failed load used to read "No prior edits recorded".
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!open) return;
    let current = true;
    setLoading(true);
    setLoadFailed(false);
    discussionService
      .getHistory(postId)
      .then((res) => {
        if (current) setHistory(res);
      })
      .catch(() => {
        if (!current) return;
        setHistory([]);
        setLoadFailed(true);
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [open, postId, reloadKey]);

  return (
    <FloatingDialog
      open={open}
      title={t("history.title", { title: postTitle })}
      onClose={onClose}
      actions={
        <Button onClick={onClose} variant="outlined" color="inherit">
          {t("actions.close")}
        </Button>
      }
    >
      {loading ? (
        <Box sx={{ display: "flex", justifyContent: "center", py: 4 }}>
          <CircularProgress size={32} />
        </Box>
      ) : loadFailed ? (
        <LoadErrorAlert message={t("history.loadError")} onRetry={() => setReloadKey((k) => k + 1)} />
      ) : history.length === 0 ? (
        <Typography sx={{ color: "text.secondary", textAlign: "center", py: 4 }}>
          {t("history.empty")}
        </Typography>
      ) : (
        <Box sx={{ display: "flex", flexDirection: "column", gap: 2.5 }}>
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            {t("history.showing", { count: history.length })}
          </Typography>
          {history.map((ver) => (
            <Paper key={ver.id} variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
              <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 1.5, flexWrap: "wrap", gap: 1 }}>
                <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
                  <MetaBadge label={t("history.versionLabel", { n: ver.versionNumber })} />
                  <DiscussionCategoryBadge categoryName={ver.categoryName} />
                </Box>
                <Typography variant="caption" sx={{ color: "text.secondary" }}>
                  <Trans ns="discussions" i18nKey="history.archivedBy" values={{ date: formatDateTimeWithTimeZone(ver.changedAt), name: ver.changedByName }} components={{ strong: <strong /> }} />
                </Typography>
              </Box>
              <Typography component="h3" variant="subtitle1" sx={{ fontWeight: 700, mb: 1 }}>
                {ver.title}
              </Typography>
              <Typography
                variant="body2"
                sx={{ whiteSpace: "pre-wrap", color: "text.primary", p: 1.5, bgcolor: "action.hover", borderRadius: 1, fontSize: 13 }}
              >
                {ver.content}
              </Typography>
            </Paper>
          ))}
        </Box>
      )}
    </FloatingDialog>
  );
}
