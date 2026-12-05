import { useState } from "react";
import { Button } from "@mui/material";
import { FloatingDialog } from "../../components/FloatingDialog";
import { useTranslation } from "../../i18n";
import { IsolatesPanel } from "./IsolatesPanel";

export function LocationIsolatesButton({ id, name, entered }: { id: number; name: string; entered: boolean }) {
  const { t } = useTranslation("identification");
  const [open, setOpen] = useState(false);
  if (!entered) return null;
  const label = t("locationIsolates", { name });
  return (
    <>
      <Button size="small" aria-label={label} onClick={() => setOpen(true)}>{t("isolates")}</Button>
      {open && (
        <FloatingDialog open title={label} onClose={() => setOpen(false)} maxWidth="lg">
          <IsolatesPanel sampleLocationId={id} entered={entered} />
        </FloatingDialog>
      )}
    </>
  );
}
