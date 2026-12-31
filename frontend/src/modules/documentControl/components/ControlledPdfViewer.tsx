import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Typography, useMediaQuery, useTheme } from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { statusLabel } from "../../../theme/statusTokens";
import { StatusBadge } from "../../../components/StatusBadge";
import { useTranslation } from "../../../i18n";
import { phoneTarget } from "../documentControlStyles";
import { PdfPane } from "./workspace/PdfPane";

interface ControlledPdfViewerProps {
  open: boolean;
  onClose: () => void;
  fileId: number | null;
  fileName?: string;
  companyDocumentCode: string;
  microLimsDocumentId: string;
  revisionNumber: string;
  title: string;
  revisionStatus: string;
}

// The reader window: one PDF, its real status, and nothing that records anything by itself. The server
// records that the assigned person opened it when the file is fetched.
export function ControlledPdfViewer({
  open, onClose, fileId, fileName, companyDocumentCode, microLimsDocumentId, revisionNumber, title, revisionStatus
}: ControlledPdfViewerProps) {
  const { t } = useTranslation("documentControl");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  // Only the revision in use is for the laboratory; every other one says so on its badge.
  const notForUse = revisionStatus !== "" && revisionStatus !== "Effective";

  return (
    <Dialog open={open} onClose={onClose} maxWidth="lg" fullWidth fullScreen={isPhone} aria-labelledby="controlled-viewer-title"
      slotProps={{ paper: { sx: { height: { xs: "100%", sm: "92vh" } } } }}>
      <DialogTitle component="div" sx={{ display: "flex", alignItems: "flex-start", gap: 1, borderBottom: 1, borderColor: "divider" }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1 }}>
            <Typography id="controlled-viewer-title" component="h2" variant="h6" sx={{ fontWeight: 700, overflowWrap: "anywhere" }}>
              {companyDocumentCode}: {title}
            </Typography>
            <StatusBadge
              status={revisionStatus}
              label={notForUse ? t("pdfViewer.notForUse", { status: statusLabel(revisionStatus, t) }) : undefined}
            />
          </Box>
          <Typography variant="caption" sx={{ color: "text.secondary" }}>
            {t("pdfViewer.subtitle", { id: microLimsDocumentId, rev: revisionNumber })}
          </Typography>
        </Box>
        <IconButton aria-label={t("pdfViewer.closeIcon")} onClick={onClose} sx={{ minWidth: 44, minHeight: 44 }}>
          <CloseIcon />
        </IconButton>
      </DialogTitle>

      <DialogContent sx={{ p: 0, display: "flex", flexDirection: "column", bgcolor: "background.default" }}>
        {open && (
          <Box sx={{ flex: 1, minHeight: 0 }}>
            <PdfPane
              key={fileId ?? "none"}
              current={fileId ? { fileId, fileName: fileName || `${companyDocumentCode}_rev${revisionNumber}.pdf`, revisionNumber, status: revisionStatus } : null}
              label={t("common.rev", { number: revisionNumber })}
            />
          </Box>
        )}
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 1.5, borderTop: 1, borderColor: "divider", justifyContent: "space-between", gap: 1 }}>
        <Typography variant="caption" sx={{ color: "text.secondary" }}>{t("pdfViewer.footer")}</Typography>
        <Button type="button" variant="contained" onClick={onClose} sx={phoneTarget}>{t("pdfViewer.close")}</Button>
      </DialogActions>
    </Dialog>
  );
}
