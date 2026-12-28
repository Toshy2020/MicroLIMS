import { useEffect, useRef, useState } from "react";
import { Alert, Button, Checkbox, CircularProgress, FormControlLabel, Stack, Typography } from "@mui/material";
import { FloatingDialog } from "../../../../components/FloatingDialog";
import { useTranslation } from "../../../../i18n";
import { serverMessage } from "../../../../utils/errorMessage";
import { MaterialService } from "../services/MaterialService";
import type { MaterialItem } from "../types/materialTypes";

export interface StockPrint {
  rows: MaterialItem[];
  includeHeld: boolean;
}

interface Props {
  open: boolean;
  // Whose stock will be on the paper.
  laboratoryName: string;
  onClose: () => void;
  // Called with the server's list; the page renders it into the printed table.
  onReady: (print: StockPrint) => void;
  // Called once the window has left the screen after a successful read, so it is not printed itself.
  onPrint: () => void;
}

export function PrintStockDialog({ open, laboratoryName, onClose, onReady, onPrint }: Props) {
  const { t } = useTranslation("inventory");
  const [includeHeld, setIncludeHeld] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const printAfterClose = useRef(false);
  const attempt = useRef(0);

  useEffect(() => {
    // A window closed or opened again never acts on an earlier read.
    attempt.current += 1;
    if (!open) return;
    printAfterClose.current = false;
    setIncludeHeld(false);
    setBusy(false);
    setError(null);
  }, [open]);

  const print = async () => {
    const mine = ++attempt.current;
    setBusy(true);
    setError(null);
    try {
      const rows = (await MaterialService.getForPrint(includeHeld)) as MaterialItem[];
      if (mine !== attempt.current) return;
      onReady({ rows, includeHeld });
      printAfterClose.current = true;
      onClose();
    } catch (err: unknown) {
      if (mine !== attempt.current) return;
      setError(serverMessage(err) || t("materials.print.failed"));
    } finally {
      if (mine === attempt.current) setBusy(false);
    }
  };

  return (
    <FloatingDialog
      open={open}
      title={t("materials.print.title")}
      onClose={onClose}
      maxWidth="xs"
      busy={busy}
      onExited={() => {
        if (!printAfterClose.current) return;
        printAfterClose.current = false;
        onPrint();
      }}
      actions={
        <>
          <Button onClick={onClose} disabled={busy}>{t("common.cancel")}</Button>
          <Button variant="contained" onClick={print} disabled={busy} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : undefined}>
            {t("materials.print.submit")}
          </Button>
        </>
      }
    >
      <Stack spacing={1.5}>
        {error && <Alert severity="error">{error}</Alert>}
        <Typography variant="body2">{t("materials.print.laboratory", { name: laboratoryName })}</Typography>
        <FormControlLabel
          control={<Checkbox checked={includeHeld} onChange={(e) => setIncludeHeld(e.target.checked)} disabled={busy} />}
          label={t("materials.print.includeHeld")}
        />
        <Typography variant="body2" color="text.secondary">{t("materials.print.never")}</Typography>
      </Stack>
    </FloatingDialog>
  );
}
