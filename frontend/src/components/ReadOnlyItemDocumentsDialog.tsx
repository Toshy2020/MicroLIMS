import { useState, useEffect } from "react";
import {
  Button,
  Box,
  Typography,
  Stack,
  Paper,
  Chip,
  Divider,
  CircularProgress,
  Alert,
  Accordion,
  AccordionSummary,
  AccordionDetails,
} from "@mui/material";
import VerifiedIcon from "@mui/icons-material/Verified";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { useTranslation } from "../i18n";
import { Ltr } from "./Ltr";
import { CategoryBadge } from "./StatusBadge";
import {
  ItemDocumentService,
  ItemDocumentDto,
  ItemDocumentType,
  MaterialDocumentStatus,
} from "../modules/laboratoryConfiguration/items/services/ItemDocumentService";
import { FloatingDialog } from "./FloatingDialog";
import { ItemDocumentActionButtons } from "./ItemDocumentActionButtons";
import { ItemStmPanel } from "./ItemStmPanel";
import { formatDateTimeWithTimeZone, formatLabCalendarDate } from "../utils/formatDate";

interface ReadOnlyItemDocumentsDialogProps {
  open: boolean;
  itemId: number | null;
  itemName: string;
  itemCode?: string;
  category?: string;
  onClose: () => void;
}

export function ReadOnlyItemDocumentsDialog({
  open,
  itemId,
  itemName,
  itemCode,
  category,
  onClose,
}: ReadOnlyItemDocumentsDialogProps) {
  const { t } = useTranslation();
  const [documents, setDocuments] = useState<ItemDocumentDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open && itemId) {
      setLoading(true);
      setError(null);
      ItemDocumentService.getDocumentsForItem(itemId)
        .then(setDocuments)
        .catch(() => setError("load"))
        .finally(() => setLoading(false));
    }
  }, [open, itemId]);

  const currentVr = documents.find(
    (d) => d.documentType === ItemDocumentType.VerificationReport && d.status === MaterialDocumentStatus.Current
  );

  const historicalVrs = documents.filter(
    (d) => d.documentType === ItemDocumentType.VerificationReport && d.status !== MaterialDocumentStatus.Current
  );

  const formatFileSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const formatDate = (dateStr?: string | null) => {
    if (!dateStr) return "—";
    return formatLabCalendarDate(dateStr);
  };

  const formatDateTime = (dateStr?: string | null) => {
    if (!dateStr) return "—";
    return formatDateTimeWithTimeZone(dateStr);
  };

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      maxWidth="sm"
      titleSx={{ pb: 1 }}
      title={
        <Box component="span" sx={{ display: "block" }}>
          <Typography component="span" variant="h6" sx={{ fontWeight: 700, fontSize: 16 }}>
            {t("components.readOnlyItemDocuments.title")}
          </Typography>
          <Stack
            component="span"
            direction="row"
            spacing={1}
            sx={{
              alignItems: "center",
              mt: 0.5,
            }}
          >
            <Typography component="span" variant="body2" sx={{ color: "text.primary", fontWeight: 700 }}>
              {itemName}
            </Typography>
            {itemCode && (
              <Typography component="span" variant="body2" sx={{ color: "text.secondary" }}>
                ({itemCode})
              </Typography>
            )}
            {category && <CategoryBadge category={category} />}
          </Stack>
        </Box>
      }
      actions={
        <Button onClick={onClose} variant="contained" color="primary">
          {t("components.readOnlyItemDocuments.close")}
        </Button>
      }
    >
      <Stack spacing={2.5}>
        {/* Effective STM from Document Library */}
        {itemId && <ItemStmPanel itemId={itemId} />}

        <Divider />

        {/* Verification Report Section */}
        <Box>
          <Typography
            variant="subtitle2"
            sx={{ fontWeight: 700, mb: 1, display: "flex", alignItems: "center", gap: 1 }}
          >
            <VerifiedIcon fontSize="small" sx={{ color: "success.main" }} />
            {t("components.readOnlyItemDocuments.verificationReport")}
          </Typography>

          {loading ? (
            <Box sx={{ display: "flex", justifyContent: "center", py: 2 }}>
              <CircularProgress size={24} />
            </Box>
          ) : error ? (
            <Alert severity="error">{t("components.readOnlyItemDocuments.loadFailed")}</Alert>
          ) : (
            <>
              {currentVr ? (
                <ReadOnlyDocumentCard
                  doc={currentVr}
                  formatFileSize={formatFileSize}
                  formatDate={formatDate}
                  formatDateTime={formatDateTime}
                />
              ) : (
                <Paper
                  sx={{
                    p: 1.5,
                    border: "1px dashed",
                    borderColor: "divider",
                    bgcolor: "action.hover",
                  }}
                >
                  <Typography variant="body2" sx={{ color: "text.secondary", fontSize: 12 }}>
                    {t("components.readOnlyItemDocuments.noActiveReport")}
                  </Typography>
                </Paper>
              )}

              {historicalVrs.length > 0 && (
                <Accordion
                  sx={{
                    mt: 1,
                    border: "1px solid",
                    borderColor: "divider",
                    boxShadow: "none",
                  }}
                >
                  <AccordionSummary expandIcon={<ExpandMoreIcon fontSize="small" />}>
                    <Typography
                      variant="caption"
                      sx={{ fontWeight: 600, color: "text.secondary" }}
                    >
                      {t("components.readOnlyItemDocuments.historical", { count: historicalVrs.length })}
                    </Typography>
                  </AccordionSummary>
                  <AccordionDetails sx={{ pt: 0 }}>
                    <Stack spacing={1}>
                      {historicalVrs.map((doc) => (
                        <ReadOnlyDocumentCard
                          key={doc.id}
                          doc={doc}
                          formatFileSize={formatFileSize}
                          formatDate={formatDate}
                          formatDateTime={formatDateTime}
                          isHistorical
                        />
                      ))}
                    </Stack>
                  </AccordionDetails>
                </Accordion>
              )}
            </>
          )}
        </Box>
      </Stack>
    </FloatingDialog>
  );
}

function ReadOnlyDocumentCard({
  doc,
  formatFileSize,
  formatDate,
  formatDateTime,
  isHistorical = false,
}: {
  doc: ItemDocumentDto;
  formatFileSize: (b: number) => string;
  formatDate: (d?: string | null) => string;
  formatDateTime: (d?: string | null) => string;
  isHistorical?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Paper
      sx={{
        p: 1.75,
        border: "1px solid",
        borderColor: isHistorical ? "divider" : "primary.main",
        borderRadius: 1.5,
        bgcolor: isHistorical ? "action.hover" : "background.paper",
      }}
    >
      <Stack
        direction="row"
        spacing={1}
        sx={{
          justifyContent: "space-between",
          alignItems: "flex-start",
        }}
      >
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Stack
            useFlexGap
            direction="row"
            spacing={1}
            sx={{
              alignItems: "center",
              flexWrap: "wrap",
              mb: 0.5,
            }}
          >
            <Typography variant="subtitle2" sx={{ fontWeight: 700, fontSize: 13, color: "text.primary" }}>
              {doc.originalFileName}
            </Typography>
            <Chip
              label={doc.version}
              size="small"
              color={isHistorical ? "default" : "primary"}
              sx={{ fontWeight: 700, fontSize: 12, height: 20 }}
            />
            {isHistorical && (
              <Chip
                label={t("components.readOnlyItemDocuments.superseded")}
                size="small"
                color="warning"
                sx={{ fontWeight: 600, fontSize: 12, height: 20 }}
              />
            )}
          </Stack>

          <Typography variant="caption" component="div" sx={{ color: "text.secondary", fontSize: 12 }}>
            {t("components.readOnlyItemDocuments.effective")} <strong><Ltr>{formatDate(doc.effectiveDate)}</Ltr></strong> • {t("components.readOnlyItemDocuments.size")} <Ltr>{formatFileSize(doc.fileSizeBytes)}</Ltr>
          </Typography>
          <Typography variant="caption" component="div" sx={{ color: "text.secondary", fontSize: 12 }}>
            {t("components.readOnlyItemDocuments.uploadedBy")} <strong>{doc.uploadedByUserName}</strong> {t("components.readOnlyItemDocuments.on")} <Ltr>{formatDateTime(doc.uploadedAt)}</Ltr>
          </Typography>
        </Box>

        <ItemDocumentActionButtons doc={doc} buttonSx={{ textTransform: "none", fontSize: 12 }} />
      </Stack>
    </Paper>
  );
}
