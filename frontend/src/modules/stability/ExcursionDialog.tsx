import { useState } from "react";
import { Stack, TextField } from "@mui/material";
import { useTranslation } from "../../i18n";
import type { Chamber, ExcursionInput } from "../../services/stabilityService";
import { Choice, NumberField, StabilityForm } from "./StabilityFields";

export function ExcursionDialog({ chambers, onRecord, onClose }: {
  chambers: Chamber[]; onRecord: (input: ExcursionInput) => Promise<void>; onClose: () => void;
}) {
  const { t } = useTranslation("stability");
  const [chamber, setChamber] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [extreme, setExtreme] = useState<number | null>(null);
  const [description, setDescription] = useState("");
  return <StabilityForm title={t("excursion")} close={onClose} submitLabel={t("recordExcursion")}
    dirty={[chamber, from, to, description].some(Boolean) || extreme !== null}
    disabled={!chamber || !from || !to || extreme === null || !description.trim()}
    submit={async () => {
      if (extreme !== null) await onRecord({
        equipmentId: Number(chamber), fromUtc: `${from}:00Z`, toUtc: `${to}:00Z`, extremeValue: extreme, description
      });
    }}>
    <Stack spacing={2}>
      <Choice label={t("chamber")} value={chamber} onChange={setChamber}
        items={chambers.map(c => ({ value: String(c.id), label: `${c.code} · ${c.name}` }))} />
      <TextField required label={t("fromUtc")} type="datetime-local" value={from} onChange={e => setFrom(e.target.value)}
        slotProps={{ inputLabel: { shrink: true } }} />
      <TextField required label={t("toUtc")} type="datetime-local" value={to} onChange={e => setTo(e.target.value)}
        slotProps={{ inputLabel: { shrink: true } }} />
      <NumberField label={t("extreme")} value={extreme} onChange={setExtreme} helperText={t("extremeHelp")} />
      <TextField required multiline label={t("description")} value={description} onChange={e => setDescription(e.target.value)} />
    </Stack>
  </StabilityForm>;
}
