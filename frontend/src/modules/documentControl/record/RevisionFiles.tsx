import { Box, Button, Typography } from "@mui/material";
import { useTranslation } from "../../../i18n";
import { monospaceFontFamily } from "../../../theme/palette";
import { formatUtcDateTime } from "../../../utils/formatDate";
import type { DocumentRevisionDto, RevisionFileDto } from "../types/documentControlTypes";
import { formatBytes, isDraftStatus, shortHash } from "./recordModel";

export interface FileActions {
  view: (revision: DocumentRevisionDto, file: RevisionFileDto) => void;
  download: (file: RevisionFileDto) => void;
}

const TARGET = { minHeight: { xs: 44, sm: 30 } } as const;

export function RevisionFiles({ revision, actions }: { revision: DocumentRevisionDto; actions: FileActions }) {
  const { t } = useTranslation("documentControl");
  const files = revision.files ?? [];
  if (files.length === 0) {
    return <Typography variant="body2" sx={{ color: "text.secondary" }}>{t("detail.files.noFiles")}</Typography>;
  }
  return (
    <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0 }}>
      {files.map((file) => (
        <Box component="li" key={file.id} sx={{ py: 1, borderTop: "1px solid", borderColor: "divider" }}>
          <Typography variant="caption" sx={{ display: "block", color: "text.secondary" }}>
            {t(`detail.files.roles.${file.fileRole}`)}
          </Typography>
          <Typography variant="body2" sx={{ fontWeight: 700, overflowWrap: "anywhere" }}>{file.fileName}</Typography>
          <Typography variant="caption" sx={{ display: "block", color: "text.secondary" }}>
            {formatBytes(file.sizeBytes, t)} · SHA-256{" "}
            <Box component="span" title={file.contentSha256} sx={{ fontFamily: monospaceFontFamily }}>{shortHash(file.contentSha256)}</Box>
            {" · "}{file.isActive ? t("detail.files.active") : t("detail.files.superseded")}
            {" · "}{file.uploadedByName} · {formatUtcDateTime(file.uploadedAt)}
          </Typography>
          <Box sx={{ display: "flex", gap: 1, mt: 0.5, flexWrap: "wrap" }}>
            {file.fileRole === "ControlledPdf" && (
              <Button type="button" size="small" variant="outlined" sx={TARGET} aria-label={t("detail.files.viewAria", { name: file.fileName })} onClick={() => actions.view(revision, file)}>
                {t("detail.files.view")}
              </Button>
            )}
            <Button type="button" size="small" variant="outlined" sx={TARGET} aria-label={t("detail.files.downloadAria", { name: file.fileName })} onClick={() => actions.download(file)}>
              {isDraftStatus(revision.revisionStatus) ? t("detail.files.downloadDraft") : t("detail.files.download")}
            </Button>
          </Box>
        </Box>
      ))}
    </Box>
  );
}
