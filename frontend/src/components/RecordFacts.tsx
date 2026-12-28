import type { ReactNode } from "react";
import { Box } from "@mui/material";

// Text by default; a window that needs a link in a value asks for Fact<ReactNode>.
export interface Fact<V = string> { label: string; value: V }

/** Labelled pairs of a record or of the record a window is about. */
export function RecordFacts({ facts }: { facts: Fact<ReactNode>[] }) {
  return <Box component="dl" sx={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", columnGap: 2, rowGap: 0.5, fontVariantNumeric: "tabular-nums", m: 0 }}>
    {facts.map(fact => <Box key={fact.label} sx={{ display: "contents" }}>
      <Box component="dt" sx={{ color: "text.secondary" }}>{fact.label}</Box>
      <Box component="dd" sx={{ m: 0, overflowWrap: "anywhere" }}>{fact.value}</Box>
    </Box>)}
  </Box>;
}
