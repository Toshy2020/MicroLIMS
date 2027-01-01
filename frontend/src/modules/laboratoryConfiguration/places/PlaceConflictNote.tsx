import { Typography, useTheme } from "@mui/material";

interface PlaceConflictNoteProps {
  label: string;
  value: string;
}

export function PlaceConflictNote({ label, value }: PlaceConflictNoteProps) {
  const theme = useTheme();
  return (
    <Typography
      role="status"
      sx={{ fontSize: 12, color: theme.custom.status.inconclusive.text, mt: 0.5 }}
    >
      {label}: {value}
    </Typography>
  );
}
