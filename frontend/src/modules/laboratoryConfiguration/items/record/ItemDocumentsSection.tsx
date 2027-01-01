import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Box,
  Button,
  Chip,
  Divider,
  Paper,
  Stack,
  Typography
} from "@mui/material";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import UploadFileIcon from "@mui/icons-material/UploadFile";
import VerifiedIcon from "@mui/icons-material/Verified";
import { Trans } from "react-i18next";
import { ItemDocumentActionButtons } from "../../../../components/ItemDocumentActionButtons";
import { ItemStmPanel } from "../../../../components/ItemStmPanel";
import { LoadErrorAlert } from "../../../../components/LoadErrorAlert";
import { useTranslation } from "../../../../i18n";
import { formatDateTimeWithTimeZone, formatLabCalendarDate } from "../../../../utils/formatDate";
import {
  ItemDocumentType,
  MaterialDocumentStatus,
  type ItemDocumentDto
} from "../services/ItemDocumentService";

interface ItemDocumentsSectionProps {
  itemId: number;
  documents: ItemDocumentDto[];
  docsError: boolean;
  canUpload: boolean;
  onRetry: () => void;
  onUploadClick: () => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function ItemDocumentsSection({
  itemId,
  documents,
  docsError,
  canUpload,
  onRetry,
  onUploadClick
}: ItemDocumentsSectionProps) {
  const { t } = useTranslation("labConfig");
  const currentVr = documents.find(
    (d) => d.documentType === ItemDocumentType.VerificationReport && d.status === MaterialDocumentStatus.Current
  );
  const historicalVrs = documents.filter(
    (d) => d.documentType === ItemDocumentType.VerificationReport && d.status !== MaterialDocumentStatus.Current
  );

  return (
    <Stack spacing={3}>
      <ItemStmPanel itemId={itemId} />
      <Divider />
      <Box>
        <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", mb: 1.5, gap: 1, flexWrap: "wrap" }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 700, display: "flex", alignItems: "center", gap: 1 }}>
            <VerifiedIcon fontSize="small" sx={{ color: "success.main" }} />
            {t("items.workspace.documents.heading")}
          </Typography>
          {canUpload && (
            <Button
              size="small"
              variant="outlined"
              startIcon={<UploadFileIcon fontSize="small" />}
              onClick={onUploadClick}
              sx={{ minHeight: { xs: 44, sm: undefined }, textTransform: "none" }}
            >
              {t("items.workspace.documents.uploadButton")}
            </Button>
          )}
        </Stack>

        {docsError ? (
          <LoadErrorAlert message={t("itemsRecord.documentsLoadError")} onRetry={onRetry} />
        ) : currentVr ? (
          <DocumentCard doc={currentVr} />
        ) : (
          <Paper sx={{ p: 2, textAlign: "center", border: "1px dashed", borderColor: "divider", bgcolor: "action.hover" }}>
            <Typography variant="body2" color="text.secondary">
              {t("items.workspace.documents.empty")}
            </Typography>
          </Paper>
        )}

        {!docsError && historicalVrs.length > 0 && (
          <Accordion sx={{ mt: 1, border: "1px solid", borderColor: "divider", boxShadow: "none" }}>
            <AccordionSummary expandIcon={<ExpandMoreIcon fontSize="small" />}>
              <Typography variant="caption" sx={{ fontWeight: 600, color: "text.secondary" }}>
                {t("items.workspace.documents.historicalHeading", { count: historicalVrs.length })}
              </Typography>
            </AccordionSummary>
            <AccordionDetails sx={{ pt: 0 }}>
              <Stack spacing={1}>
                {historicalVrs.map((doc) => (
                  <DocumentCard key={doc.id} doc={doc} isHistorical />
                ))}
              </Stack>
            </AccordionDetails>
          </Accordion>
        )}
      </Box>
    </Stack>
  );
}

function DocumentCard({ doc, isHistorical = false }: { doc: ItemDocumentDto; isHistorical?: boolean }) {
  const { t } = useTranslation("labConfig");
  return (
    <Paper
      sx={{
        p: 2,
        border: "1px solid",
        borderColor: isHistorical ? "divider" : "primary.main",
        borderRadius: 1.5,
        bgcolor: isHistorical ? "action.hover" : "background.paper",
        opacity: isHistorical ? 0.8 : 1
      }}
    >
      <Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ justifyContent: "space-between", alignItems: { xs: "stretch", sm: "flex-start" } }}>
        <Box>
          <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap", mb: 0.5 }}>
            <Typography variant="subtitle2" sx={{ fontWeight: 700, color: "text.primary" }}>
              {doc.originalFileName}
            </Typography>
            <Chip
              label={doc.version}
              size="small"
              color={isHistorical ? "default" : "primary"}
              sx={{ fontWeight: 700, fontSize: 12, height: 20 }}
            />
            {isHistorical && (
              <Chip label={t("items.workspace.documents.superseded")} size="small" color="warning" sx={{ fontWeight: 600, fontSize: 12, height: 20 }} />
            )}
          </Stack>
          <Typography variant="caption" component="div" color="text.secondary" sx={{ mt: 0.5 }}>
            <Trans
              i18nKey="items.workspace.documents.effectiveAndSize"
              ns="labConfig"
              values={{
                date: doc.effectiveDate ? formatLabCalendarDate(doc.effectiveDate) : "—",
                size: formatFileSize(doc.fileSizeBytes)
              }}
              components={{ bold: <strong /> }}
            />
          </Typography>
          <Typography variant="caption" component="div" color="text.secondary" sx={{ mt: 0.25 }}>
            <Trans
              i18nKey="items.workspace.documents.uploadedBy"
              ns="labConfig"
              values={{
                user: doc.uploadedByUserName,
                dateTime: doc.uploadedAt ? formatDateTimeWithTimeZone(doc.uploadedAt) : "—"
              }}
              components={{ bold: <strong /> }}
            />
          </Typography>
        </Box>
        <ItemDocumentActionButtons doc={doc} buttonSx={{ textTransform: "none", minHeight: { xs: 44, sm: undefined } }} />
      </Stack>
    </Paper>
  );
}
