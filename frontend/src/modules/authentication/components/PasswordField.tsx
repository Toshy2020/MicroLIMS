import { useState, type Ref } from "react";
import { IconButton, InputAdornment, TextField, type TextFieldProps } from "@mui/material";
import Visibility from "@mui/icons-material/Visibility";
import VisibilityOff from "@mui/icons-material/VisibilityOff";
import { useTranslation } from "../../../i18n";

export interface PasswordFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: "current-password" | "new-password";
  autoFocus?: boolean;
  onBlur?: TextFieldProps["onBlur"];
  error?: string;
  inputRef?: Ref<HTMLInputElement>;
}

/**
 * A required password field with its own show/hide toggle. Hidden until asked. The toggle keeps one name
 * ("Show <field>") and reports its state with aria-pressed; pressing it leaves focus and the cursor in the field.
 */
export function PasswordField({ label, value, onChange, autoComplete, autoFocus, onBlur, error, inputRef }: PasswordFieldProps) {
  const { t } = useTranslation("account");
  const [shown, setShown] = useState(false);
  return (
    <TextField
      label={label}
      type={shown ? "text" : "password"}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      autoComplete={autoComplete}
      autoFocus={autoFocus}
      onBlur={onBlur}
      error={Boolean(error)}
      helperText={error}
      inputRef={inputRef}
      required
      slotProps={{
        // A shown password is still a password: no spell checking (it can send text away) and no autocorrection.
        htmlInput: { spellCheck: false, autoCapitalize: "off", autoCorrect: "off" },
        input: {
          endAdornment: (
            <InputAdornment position="end">
              <IconButton
                type="button"
                size="small"
                edge="end"
                aria-label={t("passwordField.show", { field: label })}
                aria-pressed={shown}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setShown((prev) => !prev)}
                sx={{ minWidth: 24, minHeight: 24 }}
              >
                {shown ? <VisibilityOff fontSize="small" /> : <Visibility fontSize="small" />}
              </IconButton>
            </InputAdornment>
          )
        }
      }}
    />
  );
}
