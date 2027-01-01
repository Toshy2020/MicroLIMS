import { useEffect, useState } from "react";
import { Alert, Box, Button, CircularProgress, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";
import { toast } from "sonner";
import { useTranslation } from "../../../../i18n";
import { getErrorMessage, serverMessage } from "../../../../utils/errorMessage";
import { monospaceFontFamily } from "../../../../theme/palette";
import { documentControlService } from "../../services/documentControlService";
import { isDraftStatus, shortHash } from "../../record/recordModel";

export interface PdfSource {
  fileId: number;
  fileName: string;
  revisionNumber: string;
  sha256?: string;
  status: string;
}

export const pdfSource = (
  revision: { revisionNumber: string; revisionStatus: string } | null | undefined,
  file: { id: number; fileName: string; contentSha256?: string } | null | undefined
): PdfSource | null =>
  revision && file
    ? { fileId: file.id, fileName: file.fileName, revisionNumber: revision.revisionNumber, sha256: file.contentSha256, status: revision.revisionStatus }
    : null;

const target = { minHeight: { xs: 44, sm: 34 } } as const;

// One PDF. A file that cannot be shown says so and can be asked for again; it decides nothing about the window.
function PdfFrame({ source }: { source: PdfSource }) {
  const { t } = useTranslation("documentControl");
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    let loaded: string | null = null;
    setUrl(null);
    setError(null);
    documentControlService
      .viewFileBlob(source.fileId)
      .then((file) => {
        loaded = file.url;
        if (active) setUrl(file.url);
        else window.URL.revokeObjectURL(file.url);
      })
      .catch((err: unknown) => {
        if (!active) return;
        const message = serverMessage(err) ?? getErrorMessage(err, t("pdfViewer.loadError"));
        // A file that no longer matches its recorded hash is named as such, not as a passing fault.
        setError(message.toLowerCase().includes("integrity") ? t("pdfViewer.integrityError") : message);
      });
    return () => {
      active = false;
      if (loaded) window.URL.revokeObjectURL(loaded);
    };
  }, [source.fileId, attempt, t]);

  const title = t("workspace.pdfTitle", { number: source.revisionNumber });
  return (
    <Box sx={{ flex: 1, minWidth: 0, minHeight: { xs: 320, sm: 0 }, display: "flex", flexDirection: "column", border: 1, borderColor: "divider", borderRadius: 1, bgcolor: "background.paper", overflow: "hidden" }}>
      {error ? (
        <Box sx={{ m: "auto", p: 2 }}>
          <Alert severity="error" action={<Button type="button" color="inherit" size="small" onClick={() => setAttempt((n) => n + 1)} sx={target}>{t("workspace.retry")}</Button>}>
            {t("workspace.pdfFailed", { number: source.revisionNumber })} {error}
          </Alert>
        </Box>
      ) : url ? (
        <Box component="iframe" src={`${url}#toolbar=0`} title={title} sx={{ border: 0, width: "100%", flex: 1 }} />
      ) : (
        <Box sx={{ m: "auto", p: 2, textAlign: "center" }} role="status">
          <CircularProgress size={32} aria-hidden="true" />
          <Typography variant="body2">{t("pdfViewer.loading")}</Typography>
        </Box>
      )}
    </Box>
  );
}

interface PdfPaneProps {
  // The revision the window decides on.
  current: PdfSource | null;
  // The revision in use, when it is another one.
  previous?: PdfSource | null;
  label: string;
  // The Word source of the current revision, when it has one.
  wordSource?: { id: number; fileName: string } | null;
  // Left out while the window already shows the PDF full screen.
  onFullScreen?: () => void;
}

export function PdfPane({ current, previous, label, wordSource, onFullScreen }: PdfPaneProps) {
  const { t } = useTranslation("documentControl");
  const [view, setView] = useState<"current" | "previous" | "both">("current");
  const other = previous && previous.fileId !== current?.fileId ? previous : null;
  const shown = view === "previous" && other ? other : current;
  const both = view === "both" && !!other;
  // A PDF once shown stays in place, hidden: showing it again neither downloads it nor moves it.
  const [seen, setSeen] = useState<number[]>([]);
  const visible = (both ? [current, other] : [shown]).filter((s): s is PdfSource => !!s);
  const missing = visible.filter((s) => !seen.includes(s.fileId));
  if (missing.length > 0) setSeen([...seen, ...missing.map((s) => s.fileId)]);
  const downloadLabel = (source: PdfSource) => (isDraftStatus(source.status) ? t("detail.files.downloadDraft") : t("workspace.download"));
  const hashLine = (source: PdfSource) => source.sha256 && (
    <Typography variant="caption" sx={{ color: "text.secondary", fontFamily: monospaceFontFamily }}>
      {t("workspace.sha", { hash: shortHash(source.sha256) })}
    </Typography>
  );

  const download = async (source: { fileId: number; fileName: string }) => {
    try {
      await documentControlService.downloadFile(source.fileId, source.fileName);
    } catch (err: unknown) {
      toast.error(serverMessage(err) ?? getErrorMessage(err, t("pdfViewer.downloadError")), { duration: Infinity });
    }
  };

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 1, p: 1.5, height: "100%", boxSizing: "border-box", minHeight: 0 }}>
      <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1 }}>
        {other && current && (
          <ToggleButtonGroup exclusive size="small" value={view} onChange={(_, next: typeof view | null) => next && setView(next)} aria-label={t("workspace.pdfChoice")}>
            <ToggleButton value="current" sx={target}>{t("common.rev", { number: current.revisionNumber })}</ToggleButton>
            <ToggleButton value="previous" sx={target}>{t("common.rev", { number: other.revisionNumber })}</ToggleButton>
            <ToggleButton value="both" sx={target}>{t("workspace.sideBySide")}</ToggleButton>
          </ToggleButtonGroup>
        )}
        <Typography variant="body2" sx={{ fontWeight: 700, flex: 1 }}>{label}</Typography>
        {shown && !both && (
          <Button type="button" variant="outlined" size="small" onClick={() => void download(shown)} sx={target}>
            {downloadLabel(shown)}
          </Button>
        )}
        {wordSource && (
          <Button type="button" variant="outlined" size="small" onClick={() => void download({ fileId: wordSource.id, fileName: wordSource.fileName })} sx={target}>
            {t("workspace.downloadWord")}
          </Button>
        )}
        {shown && onFullScreen && (
          <Button type="button" variant="outlined" size="small" onClick={onFullScreen} sx={target}>{t("workspace.fullScreen")}</Button>
        )}
      </Box>

      {!current ? (
        <Alert severity="warning">{t("workspace.noPdf")}</Alert>
      ) : (
        <Box sx={{ flex: 1, minHeight: 0, display: "flex", flexDirection: { xs: "column", md: "row" }, gap: 1 }}>
          {[current, other].filter((s): s is PdfSource => !!s && seen.includes(s.fileId)).map((source) => {
            const on = visible.some((v) => v.fileId === source.fileId);
            return (
              <Box key={source.fileId} hidden={!on} sx={{ flex: 1, minWidth: 0, minHeight: 0, display: on ? "flex" : "none", flexDirection: "column", gap: 0.5 }}>
                {both && (
                  <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1 }}>
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>{t("common.rev", { number: source.revisionNumber })}</Typography>
                    {hashLine(source)}
                    <Button type="button" variant="outlined" size="small" onClick={() => void download(source)} sx={{ ...target, marginInlineStart: "auto" }}
                      aria-label={t("common.namedControl", { action: downloadLabel(source), subject: t("common.rev", { number: source.revisionNumber }) })}>
                      {downloadLabel(source)}
                    </Button>
                  </Box>
                )}
                <PdfFrame source={source} />
              </Box>
            );
          })}
        </Box>
      )}

      {shown && !both && hashLine(shown)}
    </Box>
  );
}
