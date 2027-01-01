import { useId, type ReactNode } from "react";
import { Box, Paper, Typography } from "@mui/material";

/** One titled card of the instrument's page. */
export function SectionCard({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <Paper variant="outlined" component="section" aria-labelledby={id} sx={{ p: 2, minWidth: 0 }}>
      <Typography id={id} component="h2" variant="subtitle1" sx={{ fontWeight: 700, mb: 1 }}>
        {title}
      </Typography>
      <Box>{children}</Box>
    </Paper>
  );
}

export const CARD_GRID = { display: "grid", gap: 2, gridTemplateColumns: { xs: "minmax(0, 1fr)", lg: "repeat(3, minmax(0, 1fr))" }, alignItems: "stretch" } as const;
