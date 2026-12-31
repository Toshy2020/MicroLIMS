import { useId } from "react";
import { Box, FormControlLabel, Radio, RadioGroup, Typography } from "@mui/material";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";

export interface Choice<T extends string> {
  value: T;
  label: string;
  // Why this choice cannot be taken. It stays focusable so that the reason is read.
  refusal?: string | null;
  refused?: boolean;
}

interface Props<T extends string> {
  label: string;
  choices: Choice<T>[];
  value: T | null;
  onChange: (value: T) => void;
  disabled?: boolean;
}

/** The decisions of a workspace window as one radio group; a refused one says why in words. */
export function DecisionChoices<T extends string>({ label, choices, value, onChange, disabled }: Props<T>) {
  const id = useId();
  return (
    <Box sx={{ display: "grid", gap: 0.5 }}>
      <RadioGroup row aria-label={label} value={value ?? ""} sx={{ gap: 1, flexDirection: { xs: "column", sm: "row" } }}>
        {choices.map((choice) => (
          <FormControlLabel
            key={choice.value}
            value={choice.value}
            disabled={disabled}
            label={choice.label}
            control={
              <Radio
                size="small"
                slotProps={{
                  input: {
                    "aria-disabled": choice.refused || undefined,
                    "aria-describedby": choice.refused && choice.refusal ? `${id}-${choice.value}` : undefined
                  }
                }}
              />
            }
            onChange={() => {
              if (!choice.refused) onChange(choice.value);
            }}
            sx={{
              m: 0,
              pr: 1.5,
              border: 1,
              borderStyle: choice.refused ? "dashed" : "solid",
              borderColor: value === choice.value ? "primary.main" : "text.secondary",
              borderRadius: 1,
              minHeight: { xs: 44, sm: 36 },
              ...(value === choice.value && { bgcolor: "action.selected", fontWeight: 700 }),
              ...(choice.refused && { opacity: 0.7, cursor: "not-allowed" })
            }}
          />
        ))}
      </RadioGroup>
      {choices.filter((c) => c.refused && c.refusal).map((choice) => (
        <Typography key={choice.value} id={`${id}-${choice.value}`} variant="caption" sx={{ display: "flex", gap: 0.5, color: "text.secondary" }}>
          <LockOutlinedIcon sx={{ fontSize: 14, mt: "2px" }} aria-hidden="true" />
          <span>{choice.refusal}</span>
        </Typography>
      ))}
    </Box>
  );
}
