import { useEffect, useState } from "react";
import {
  Box,
  Typography,
  Chip,
  IconButton,
  Tooltip,
  Divider,
  CircularProgress,
  Stack
} from "@mui/material";
import VisibilityOutlinedIcon from "@mui/icons-material/VisibilityOutlined";
import SwapHorizIcon from "@mui/icons-material/SwapHoriz";
import BlockIcon from "@mui/icons-material/Block";
import { EquipmentInventoryService } from "../services/EquipmentInventoryService";
import { formatLabDate } from "../../../../utils/formatDate";
import { useAuth } from "../../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../../routes/routes";
import type { EquipmentDocument, EquipmentDocumentStatus } from "../types/equipmentTypes";
import { SupersedeEquipmentDocumentDialog } from "./SupersedeEquipmentDocumentDialog";
import { VoidEquipmentDocumentDialog } from "./VoidEquipmentDocumentDialog";
import { useTranslation } from "../../../../i18n";
import { toast } from "sonner";
import { LoadErrorAlert } from "../../../../components/LoadErrorAlert";

interface Props {
  equipmentId: number;
  refreshKey: number;
  onDocumentChanged: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

const STATUS_COLORS: Record<EquipmentDocumentStatus, "success" | "warning" | "default" | "error"> = {
  Current: "success",
  Superseded: "warning",
  Voided: "error"
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function EquipmentDocumentList({ equipmentId, refreshKey, onDocumentChanged, onDirtyChange }: Props) {
  const { t } = useTranslation("inventory");
  const { permissions } = useAuth();
  const canSupersede = permissions.includes(PERMISSIONS.EQUIPMENT_DOCUMENT_CONTROL);

  const [documents, setDocuments] = useState<EquipmentDocument[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [supersedeTarget, setSupersedeTarget] = useState<EquipmentDocument | null>(null);
  const [voidTarget, setVoidTarget] = useState<EquipmentDocument | null>(null);
  const [supersedeDirty, setSupersedeDirty] = useState(false);
  const [voidDirty, setVoidDirty] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    onDirtyChange?.(supersedeDirty || voidDirty);
  }, [supersedeDirty, voidDirty, onDirtyChange]);
  useEffect(() => () => { onDirtyChange?.(false); }, [onDirtyChange]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    EquipmentInventoryService.getDocuments(equipmentId, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setDocuments(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(t("equipment.documents.loadError"));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [equipmentId, refreshKey, attempt, t]);

  const handleView = async (doc: EquipmentDocument) => {
    try {
      const blob = await EquipmentInventoryService.getDocumentContent(doc.id, equipmentId);
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch {
      toast.error(t("equipment.documents.retrieveError"));
    }
  };

  if (loading) {
    return (
      <Box sx={{ display: "flex", justifyContent: "center", py: 2 }}>
        <CircularProgress size={20} />
      </Box>
    );
  }

  if (error) {
    return <LoadErrorAlert message={error} onRetry={() => setAttempt((n) => n + 1)} />;
  }

  if (documents.length === 0) {
    return (
      <Typography sx={{ fontSize: 12, color: "text.secondary", fontStyle: "italic" }}>
        {t("equipment.documents.empty")}
      </Typography>
    );
  }

  return (
    <>
      <Stack divider={<Divider />} spacing={0}>
        {documents.map((doc) => (
          <Box key={doc.id} sx={{ py: 1.5 }}>
            <Box sx={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 1 }}>
              {/* Document info */}
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, flexWrap: "wrap", mb: 0.25 }}>
                  <Typography
                    sx={{
                      fontSize: 13,
                      fontWeight: 600,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      maxWidth: 260,
                      color: doc.status === "Voided" ? "text.disabled" : "text.primary"
                    }}
                    title={doc.originalFileName}
                  >
                    {doc.originalFileName}
                  </Typography>
                  <Chip
                    id={`equip-doc-status-${doc.id}`}
                    label={t(`equipment.documents.status.${doc.status}`)}
                    size="small"
                    color={STATUS_COLORS[doc.status]}
                    variant={doc.status === "Current" ? "filled" : "outlined"}
                    sx={{ fontSize: 12, height: 20 }}
                  />
                </Box>

                <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                  {t(`equipment.documents.types.${doc.documentType}`)} · {formatBytes(doc.fileSizeBytes)}
                </Typography>
                <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                  {t("equipment.documents.uploadedBy", { name: doc.uploadedByName, date: formatLabDate(doc.uploadedAt) })}
                </Typography>

                {doc.status === "Voided" && doc.voidReason && (
                  <Typography sx={{ fontSize: 12, color: "error.main", mt: 0.25 }}>
                    {t("equipment.documents.voidedReason", { reason: doc.voidReason })}
                  </Typography>
                )}

                {doc.status === "Superseded" && doc.supersessionReason && (
                  <Typography sx={(theme) => ({ fontSize: 12, color: theme.custom.status.inconclusive.text, mt: 0.25 })}>
                    {t("equipment.documents.supersededReason", { reason: doc.supersessionReason })}
                  </Typography>
                )}
              </Box>

              {/* Action buttons */}
              <Box sx={{ display: "flex", alignItems: "center", flexShrink: 0 }}>
                <Tooltip title={t("equipment.documents.viewTooltip")}>
                  <IconButton
                    id={`view-equip-doc-${doc.id}`}
                    size="small"
                    aria-label={`${t("equipment.documents.viewTooltip")}: ${doc.originalFileName}`}
                    onClick={() => handleView(doc)}
                    sx={{ color: "primary.main" }}
                  >
                    <VisibilityOutlinedIcon fontSize="small" />
                  </IconButton>
                </Tooltip>

                {canSupersede && doc.status === "Current" && (
                  <Tooltip title={t("equipment.documents.supersedeTooltip")}>
                    <IconButton
                      id={`supersede-equip-doc-${doc.id}`}
                      size="small"
                      aria-label={`${t("equipment.documents.supersedeTooltip")}: ${doc.originalFileName}`}
                      onClick={() => setSupersedeTarget(doc)}
                      sx={{ color: "warning.main" }}
                    >
                      <SwapHorizIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                )}

                {canSupersede && doc.status !== "Voided" && (
                  <Tooltip title={t("equipment.documents.voidTooltip")}>
                    <IconButton
                      id={`void-equip-doc-${doc.id}`}
                      size="small"
                      aria-label={`${t("equipment.documents.voidTooltip")}: ${doc.originalFileName}`}
                      onClick={() => setVoidTarget(doc)}
                      sx={{ color: "error.main" }}
                    >
                      <BlockIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                )}
              </Box>
            </Box>
          </Box>
        ))}
      </Stack>

      {supersedeTarget && (
        <SupersedeEquipmentDocumentDialog
          open={supersedeTarget != null}
          document={supersedeTarget}
          equipmentId={equipmentId}
          onClose={() => setSupersedeTarget(null)}
          onDirtyChange={setSupersedeDirty}
          onSuccess={() => {
            setSupersedeTarget(null);
            onDocumentChanged();
          }}
        />
      )}

      {voidTarget && (
        <VoidEquipmentDocumentDialog
          open={voidTarget != null}
          document={voidTarget}
          equipmentId={equipmentId}
          onClose={() => setVoidTarget(null)}
          onDirtyChange={setVoidDirty}
          onSuccess={() => {
            setVoidTarget(null);
            onDocumentChanged();
          }}
        />
      )}
    </>
  );
}
