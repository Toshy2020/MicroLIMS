import { Alert, Box, Button, Typography } from "@mui/material";
import { useTranslation } from "../../../i18n";
import { Ltr } from "../../../components/Ltr";
import type { Received } from "./received";

// "A to B" only when the numbers follow one another without a gap; otherwise every number.
function numberList(numbers: string[], range: (from: string, to: string) => string): string {
  const parts = numbers.map((n) => /^(.*?)(\d+)$/.exec(n));
  const consecutive =
    numbers.length > 2 &&
    parts.every((p, i) => p && p[1] === parts[0]?.[1] && Number(p[2]) === Number(parts[0]?.[2]) + i);
  return consecutive ? range(numbers[0], numbers[numbers.length - 1]) : numbers.join(", ");
}

export function ReceivedBanner({ received, onClose, onPrint }: { received: Received; onClose: () => void; onPrint: () => void }) {
  const { t } = useTranslation("receiving");
  const numbers = numberList(received.samples.map((s) => s.referenceNumber), (from, to) => t("newSamples.banner.range", { from, to }));
  const warnings = received.samples.flatMap((s) => s.warnings.map((text) => ({ number: s.referenceNumber, text })));

  const numbersWith = (status: string) =>
    received.samples.filter((s) => s.preparationStatus === status).map((s) => s.referenceNumber);
  const ready = numbersWith("Ready");
  const toPrepare = numbersWith("NeedsPreparation");

  return (
    <Box sx={{ mb: 2 }}>
      <Alert severity="success" role="status" onClose={onClose}>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          {t("newSamples.banner.received", { count: received.samples.length, numbers })}
        </Typography>
        {ready.length > 0 && (
          <Typography variant="body2">{t("newSamples.banner.ready", { numbers: ready.join(", ") })}</Typography>
        )}
        {toPrepare.length > 0 && (
          <Typography variant="body2">{t("newSamples.banner.toPrepare", { numbers: toPrepare.join(", ") })}</Typography>
        )}
        <Button size="small" onClick={onPrint}>{t("newSamples.banner.print")}</Button>
      </Alert>
      {warnings.map((w) => (
        <Alert key={`${w.number}-${w.text}`} severity="warning" sx={{ mt: 1 }}>
          <Ltr>{w.number}</Ltr>: {w.text}
        </Alert>
      ))}
    </Box>
  );
}
