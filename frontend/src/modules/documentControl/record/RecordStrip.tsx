import { Box, Button, Paper, Typography } from "@mui/material";
import { useState } from "react";
import { useMediaQuery, useTheme } from "@mui/material";
import { RowActionsMenu } from "../../../components/lab/table/RowActionsMenu";
import type { RegisterRowAction } from "../../../components/lab/table/registerTypes";
import { useTranslation } from "../../../i18n";
import { StepStrip, type RecordStep } from "./StepStrip";

interface Props {
  // Empty when the revision has no lifecycle to show.
  steps: RecordStep[];
  caption: string;
  // What happens next and who has it.
  sentence: string;
  detail: string;
  main: { label: string; onClick: () => void } | null;
  more: RegisterRowAction[];
  // Tabs other than Document on a phone show the sentence and buttons only.
  compact: boolean;
}

const TARGET = { minHeight: { xs: 44, sm: 36 } } as const;

/** The next-step strip of the document page: the same on every tab. */
export function RecordStrip({ steps, caption, sentence, detail, main, more, compact }: Props) {
  const { t } = useTranslation("documentControl");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);

  return (
    <Paper component="section" aria-label={t("detail.steps.title")} variant="outlined" sx={{ p: 2 }}>
      {steps.length > 0 && !(compact && isPhone) && <Box sx={{ mb: 2 }}><StepStrip steps={steps} caption={caption} /></Box>}
      <Box sx={{ display: "flex", flexDirection: { xs: "column", sm: "row" }, alignItems: { sm: "center" }, gap: 1.5 }}>
        <Box sx={{ flex: 1 }}>
          <Typography sx={{ fontWeight: 700 }}>{sentence}</Typography>
          {detail && <Typography variant="body2" sx={{ color: "text.secondary" }}>{detail}</Typography>}
        </Box>
        <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
          {main && <Button type="button" variant="contained" onClick={main.onClick} sx={TARGET}>{main.label}</Button>}
          {more.length > 0 && (
            <Button type="button" variant="outlined" aria-haspopup="menu" onClick={(e) => setAnchor(e.currentTarget)} sx={TARGET}>
              {t("detail.actions.more")}
            </Button>
          )}
        </Box>
      </Box>
      <RowActionsMenu
        menuId="record-actions"
        menu={anchor ? { anchor, row: null } : null}
        actions={more}
        onClose={() => setAnchor(null)}
      />
    </Paper>
  );
}
