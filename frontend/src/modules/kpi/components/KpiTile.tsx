import type { ReactNode } from "react";
import { Chip, Paper, Stack, Typography, useTheme } from "@mui/material";
import type { SxProps, Theme } from "@mui/material";
import { KpiStrip } from "../../../components/lab";
import type { KpiDefinition, KpiEntry, KpiResult } from "../types/kpiTypes";
import { entryView, flagLabel, formatExtras, formatPrior } from "../utils/kpiFormat";
import { useTranslation } from "../../../i18n";
import { kpiDefinition, kpiName } from "../utils/kpiText";

// Gap messages and flags from the server, in the one non-failure warning tone.
export function KpiChips({ result }: { result: KpiResult }) {
  const { t } = useTranslation("kpi");
  const theme = useTheme();
  if (result.gaps.length === 0 && result.flags.length === 0) return null;
  const tone = theme.custom.status.inconclusive;
  const sx = { bgcolor: tone.bg, color: tone.text, border: `1px solid ${tone.border}`, fontSize: 12 };
  return (
    <Stack component="span" direction="row" useFlexGap sx={{ flexWrap: "wrap", gap: 0.5 }}>
      {result.gaps.map((g) => <Chip component="span" key={g.code} size="small" label={g.message} sx={sx} />)}
      {result.flags.map((f) => <Chip component="span" key={f} size="small" label={flagLabel(f, t)} sx={sx} />)}
    </Stack>
  );
}

// Typography as a block-level span: the text sits inside a <button>, where <p> is not allowed.
function Text({ children, sx }: { children: ReactNode; sx?: SxProps<Theme> }) {
  return (
    <Typography component="span" sx={[{ display: "block" }, ...(Array.isArray(sx) ? sx : [sx])]}>
      {children}
    </Typography>
  );
}

interface KpiTileProps {
  entry: KpiEntry;
  definition?: KpiDefinition;
  onOpenRecords(key: string): void;
}

export function KpiTile({ entry, definition, onOpenRecords }: KpiTileProps) {
  const { t } = useTranslation("kpi");
  const theme = useTheme();
  const view = entryView(entry, t);
  const name = kpiName(t, entry.key, entry.name);

  if (view.kind === "error") {
    const tone = theme.custom.status.detected;
    return (
      <Paper sx={{ p: 2, height: "100%", display: "flex", flexDirection: "column", border: `1px solid ${tone.border}` }}>
        <Typography sx={{ fontSize: 12.5, fontWeight: 600, color: "text.secondary" }}>{name}</Typography>
        <Typography role="alert" sx={{ fontSize: 16, fontWeight: 700, color: tone.text, my: 0.5 }}>
          {t("shared.couldNotCalculate")}
        </Typography>
        <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{view.message}</Typography>
      </Paper>
    );
  }

  const { result } = view;
  const label = view.kind === "noData" ? t("shared.noData") : view.text;
  const extras = formatExtras(entry, t);
  const isMuted = view.kind === "value" ? view.muted : undefined;

  return (
    <KpiStrip
      noMargin
      columns={{ xs: 1, sm: 1, md: 1 }}
      tiles={[
        {
          id: entry.key,
          label: name,
          value: label,
          valueSize: view.kind === "noData" ? "text" : "number",
          muted: isMuted,
          tone: view.kind === "value" && !view.muted ? "purple" : undefined,
          ariaLabel: t("tile.openRecords", { name, value: label }),
          tooltip: definition ? kpiDefinition(t, definition.key, definition.definition) : undefined,
          onClick: () => onOpenRecords(entry.key),
          footer: (
            <Stack component="span" spacing={0.5} sx={{ display: "flex" }}>
              {view.kind === "value" && view.muted && (
                <Text sx={{ fontSize: 12, color: "text.secondary" }}>{t("shared.tooFew")}</Text>
              )}
              {extras.map((x) => (
                <Text key={x.label} sx={{ fontSize: 12, color: "text.secondary" }}>{x.label} {x.text}</Text>
              ))}
              <Text sx={{ fontSize: 12, color: "text.secondary" }}>{t("tile.n", { n: result.n })}</Text>
              {result.prior != null && (
                <Text sx={{ fontSize: 12, color: "text.secondary" }}>{formatPrior(entry.unit, result.prior, t)}</Text>
              )}
              <KpiChips result={result} />
            </Stack>
          )
        }
      ]}
    />
  );
}
