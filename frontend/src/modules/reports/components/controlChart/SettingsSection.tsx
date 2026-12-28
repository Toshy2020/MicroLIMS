import { useId, type ReactNode } from "react";
import { Box, Button, Divider, Stack } from "@mui/material";
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";

// A collapsible group of settings. Its button says what is set now, so nothing is hidden by closing it.
export function SettingsSection({ title, summary, open, onToggle, children }: {
  title: string; summary: string; open: boolean; onToggle: () => void; children: ReactNode;
}) {
  const id = useId();
  return (
    <Box>
      <Divider sx={{ mb: 1 }} />
      <Box component="h3" sx={{ m: 0 }}>
        <Button fullWidth color="inherit" aria-expanded={open} aria-controls={id} onClick={onToggle}
          startIcon={open ? <ExpandLessIcon /> : <ExpandMoreIcon />}
          sx={{ justifyContent: "flex-start", textAlign: "start", textTransform: "none", px: 0.5 }}>
          <Box component="span" sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
            <Box component="span" sx={{ display: "block", fontSize: 13, fontWeight: 700 }}>{title}</Box>
            <Box component="span" sx={{ display: "block", fontSize: 12, fontWeight: 400, color: "text.secondary" }}>{summary}</Box>
          </Box>
        </Button>
      </Box>
      <Stack id={id} spacing={2} sx={{ pt: 1.5, display: open ? "flex" : "none" }}>{open && children}</Stack>
    </Box>
  );
}
