import type { ReactNode } from "react";
import { Box, Typography } from "@mui/material";

export interface Fact {
  label: string;
  value: ReactNode;
}

/** Label and value pairs as a description list; two columns where there is room. */
export function FactList({ facts, columns = 1 }: { facts: Fact[]; columns?: 1 | 2 }) {
  return (
    <Box
      component="dl"
      sx={{ m: 0, display: "grid", gap: 1, gridTemplateColumns: { xs: "1fr", sm: columns === 2 ? "1fr 1fr" : "1fr" } }}
    >
      {facts.map((fact) => (
        <Box key={fact.label} sx={{ display: "grid", gridTemplateColumns: "minmax(110px, 38%) 1fr", gap: 1 }}>
          <Typography component="dt" variant="body2" sx={{ color: "text.secondary" }}>{fact.label}</Typography>
          <Typography component="dd" variant="body2" sx={{ m: 0, fontWeight: 600, overflowWrap: "anywhere" }}>{fact.value}</Typography>
        </Box>
      ))}
    </Box>
  );
}
