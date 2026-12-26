import { useState } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  Stack,
  TextField,
  Typography
} from "@mui/material";
import { FloatingDialog } from "../../components/FloatingDialog";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { ToneBadge } from "../../components/StatusBadge";
import { DetailTable, type DetailColumn } from "../../components/lab";
import { getErrorMessage, serverMessage } from "../../utils/errorMessage";
import { Trans } from "react-i18next";
import { useTranslation } from "../../i18n";
import {
  SsoAdminService,
  type DirectoryLinkCsvRow,
  type DirectoryLinkPreviewRow
} from "./services/SsoAdminService";

export interface ImportDirectoryLinksDialogProps {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}

const MAX_ROWS = 2000;

function parseCsvRows(raw: string): DirectoryLinkCsvRow[] {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) return [];

  const parsed: DirectoryLinkCsvRow[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const parts = lines[i].split(",").map((p) => p.trim());
    const username = parts[0] ?? "";
    const companyUsername = parts[1] ?? "";
    if (
      i === 0 &&
      username.toLowerCase() === "username" &&
      companyUsername.toLowerCase().replace(/\s+/g, "") === "companyusername"
    ) {
      continue;
    }
    parsed.push({ username, companyUsername });
  }
  return parsed;
}

export function ImportDirectoryLinksDialog({ open, onClose, onImported }: ImportDirectoryLinksDialogProps) {
  const { t } = useTranslation("admin");
  const { t: tc } = useTranslation("common");
  const [csvText, setCsvText] = useState("");
  const [parsedRows, setParsedRows] = useState<DirectoryLinkCsvRow[]>([]);
  const [previewRows, setPreviewRows] = useState<DirectoryLinkPreviewRow[]>([]);
  const [skipInvalidRows, setSkipInvalidRows] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [reason, setReason] = useState("");

  const hasInvalidRows = previewRows.some((r) => r.status !== "Ok");
  const hasOkRows = previewRows.some((r) => r.status === "Ok");
  const canImport = previewRows.length > 0 && hasOkRows && (!hasInvalidRows || skipInvalidRows) && reason.trim().length > 0 && !importing && !done;

  const handleClose = () => {
    setCsvText("");
    setParsedRows([]);
    setPreviewRows([]);
    setSkipInvalidRows(false);
    setError(null);
    setSummary(null);
    setDone(false);
    setReason("");
    onClose();
  };

  const dirty = open && !done && (csvText !== "" || reason !== "" || skipInvalidRows || previewRows.length > 0);
  const closeGuard = useDiscardGuard(dirty, handleClose);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setCsvText(await file.text());
    } catch (err: unknown) {
      setError(getErrorMessage(err, t("importLinks.readError")));
      return;
    }
    setPreviewRows([]);
    setSummary(null);
    setDone(false);
    setError(null);
  };

  const handlePreview = async () => {
    setDone(false);
    setError(null);
    setSummary(null);
    const rows = parseCsvRows(csvText);
    if (rows.length === 0) {
      setError(t("importLinks.needRows"));
      return;
    }
    if (rows.length > MAX_ROWS) {
      setError(t("importLinks.maxRows", { max: MAX_ROWS }));
      return;
    }
    setPreviewing(true);
    try {
      const res = await SsoAdminService.previewLinks(rows);
      setParsedRows(rows);
      setPreviewRows(res.rows);
    } catch (err: unknown) {
      setError(serverMessage(err) ?? getErrorMessage(err, t("importLinks.previewError")));
    } finally {
      setPreviewing(false);
    }
  };

  const handleImport = async () => {
    if (!canImport) return;
    setError(null);
    setImporting(true);
    try {
      const res = await SsoAdminService.importLinks(parsedRows, reason.trim());
      setPreviewRows(res.rows);
      const count = res.applied ?? res.rows.filter((r) => r.status === "Ok").length;
      const skipped = res.rows.length - count;
      setSummary(`${t("importLinks.summaryLink", { count })}${skipped > 0 ? t("importLinks.summarySkipped", { count: skipped }) : ""}.`);
      setDone(true);
      onImported();
    } catch (err: unknown) {
      setError(serverMessage(err) ?? getErrorMessage(err, t("importLinks.importError")));
    } finally {
      setImporting(false);
    }
  };

  const previewColumns: DetailColumn<DirectoryLinkPreviewRow>[] = [
    { key: "row", label: t("importLinks.row"), render: (row) => row.row },
    { key: "username", label: t("companySignIn.username"), render: (row) => row.username },
    { key: "status", label: t("common.status"), render: (row) => <ToneBadge tone={row.status === "Ok" ? "notDetected" : "action"} label={row.status} /> },
    { key: "message", label: t("importLinks.message"), render: (row) => row.message }
  ];

  return (
    <><FloatingDialog
      open={open}
      onClose={() => { if (!importing) closeGuard.requestClose(); }}
      busy={importing}
      maxWidth="md"
      title={t("importLinks.title")}
      actions={
        <>
          <Button onClick={closeGuard.requestClose} disabled={importing}>{tc("actions.close")}</Button>
          <Button variant="outlined" onClick={handlePreview} disabled={previewing || !csvText.trim()}>
            {previewing ? t("importLinks.previewing") : t("importLinks.preview")}
          </Button>
          <Button variant="contained" onClick={handleImport} disabled={!canImport}>
            {importing ? t("importLinks.importing") : t("importLinks.import")}
          </Button>
        </>
      }
    >
      <Stack spacing={2} sx={{ mt: 1 }}>
        <Typography variant="body2" color="text.secondary">
          <Trans i18nKey="importLinks.intro" ns="admin" values={{ max: MAX_ROWS }} components={{ code: <code /> }} />
        </Typography>

        {error && <Alert severity="error" role="alert">{error}</Alert>}
        <Box role="status" aria-live="polite">{summary && <Alert severity="success" role="none">{summary}</Alert>}</Box>

        <Box>
          <Button component="label" variant="outlined" size="small">
            {t("importLinks.upload")}
            <input type="file" accept=".csv,text/csv" hidden aria-label={t("importLinks.fileAria")} onChange={handleFileChange} />
          </Button>
        </Box>

        <TextField
          label={t("importLinks.csvRows")}
          multiline
          rows={5}
          value={csvText}
          onChange={(e) => {
            setCsvText(e.target.value);
            setPreviewRows([]);
            setSummary(null);
            setDone(false);
          }}
          placeholder={"username,companyUsername\nj.smith,john.smith"}
          fullWidth
        />

        <TextField
          label={t("common.reasonForChange")}
          required
          multiline
          minRows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          slotProps={{ htmlInput: { maxLength: 500 } }}
          helperText={reason.trim() ? " " : t("importLinks.reasonHelper")}
          fullWidth
        />

        {previewRows.length > 0 && (
          <>
            <DetailTable
              label={t("importLinks.previewTable")}
              columns={previewColumns}
              rows={previewRows}
              getRowId={(row) => `${row.row}-${row.username}`}
              stickyHeader
              maxHeight={260}
              hover={false}
            />

            {hasInvalidRows && (
              <FormControlLabel
                control={
                  <Checkbox
                    checked={skipInvalidRows}
                    onChange={(e) => setSkipInvalidRows(e.target.checked)}
                  />
                }
                label={t("importLinks.skipInvalid")}
              />
            )}
          </>
        )}
      </Stack>
    </FloatingDialog>
    {closeGuard.confirmation}</>
  );
}
