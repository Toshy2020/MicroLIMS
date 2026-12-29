import { useEffect, useState } from "react";
import { Alert, Box, MenuItem, TextField } from "@mui/material";
import type { TFunction } from "i18next";
import { i18n, useTranslation } from "../../i18n";

export type LimitType = "Range" | "NotMoreThan" | "NotLessThan" | "Qualitative";

export interface LimitValues {
  alertLimit: string;
  actionLimit: string;
  specLimit: string;
  unit: string;
  limitType?: "Range" | "NotMoreThan" | "NotLessThan" | "Qualitative" | null;
  lowerLimit?: number | null;
  upperLimit?: number | null;
  lowerInclusive?: boolean;
  upperInclusive?: boolean;
  expectedResultText?: string | null;
}

export const emptyLimits: LimitValues = {
  alertLimit: "",
  actionLimit: "",
  specLimit: "",
  unit: "",
  limitType: "Range",
  lowerLimit: null,
  upperLimit: null,
  lowerInclusive: true,
  upperInclusive: true,
  expectedResultText: ""
};

// Advisory only: limits are free text (e.g. "<1"), and the ordering rule
// belongs to the backend, so this never blocks a save - it just points
// out an order that is probably a typo when all three are plain numbers.
export function limitOrderWarning(
  { alertLimit, actionLimit, specLimit }: LimitValues,
  t: TFunction = i18n.getFixedT("en", "common")
): string | null {
  const nums = [alertLimit, actionLimit, specLimit].map((s) => (s.trim() === "" ? null : Number(s.trim())));
  if (nums.some((n) => n !== null && Number.isNaN(n))) return null;
  const [alert, action, spec] = nums;
  if (alert != null && action != null && alert > action) return t("components.limitFields.alertGtAction");
  if (action != null && spec != null && action > spec) return t("components.limitFields.actionGtSpec");
  if (alert != null && spec != null && alert > spec) return t("components.limitFields.alertGtSpec");
  return null;
}

interface Props {
  idPrefix: string;
  value: LimitValues;
  onChange: (value: LimitValues) => void;
  unitRequired?: boolean;
  unitPlaceholder?: string;
  workflowType?: string;
}

export interface ChemistryLimitFieldsProps {
  idPrefix: string;
  value: LimitValues;
  onChange: (value: LimitValues) => void;
  unitPlaceholder?: string;
  /** Changing this key resets raw text and touched state for a different record. */
  resetKey?: string | number;
  /** When true (e.g. after a Save attempt), invalid fields show their error immediately. */
  showErrors?: boolean;
}

const NUMBER_RE = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

function parseRawNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  if (!NUMBER_RE.test(trimmed)) return Number.NaN;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function formatNum(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "";
  return String(n);
}

// Limit type select (Range / Not more than / Not less than / Qualitative),
// Lower, Upper, Expected result text, Unit for chemistry and other non-count tests.
export function ChemistryLimitFields({ idPrefix, value, onChange, unitPlaceholder, resetKey, showErrors = false }: ChemistryLimitFieldsProps) {
  const { t } = useTranslation();
  const limitType = value.limitType ?? "Range";

  const [lowerText, setLowerText] = useState(() => formatNum(value.lowerLimit));
  const [upperText, setUpperText] = useState(() => formatNum(value.upperLimit));
  const [lowerTouched, setLowerTouched] = useState(false);
  const [upperTouched, setUpperTouched] = useState(false);

  // Reset all raw text and touched state when switching to another record.
  useEffect(() => {
    setLowerText(formatNum(value.lowerLimit));
    setUpperText(formatNum(value.upperLimit));
    setLowerTouched(false);
    setUpperTouched(false);
    // Reset only when resetKey changes (not on every typed value update).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  // Sync raw text when value changes externally (open, reload, limitType switch).
  useEffect(() => {
    if (typeof value.lowerLimit === "number" && !Number.isFinite(value.lowerLimit)) return;
    const formatted = formatNum(value.lowerLimit);
    setLowerText((prev) => {
      const prevParsed = parseRawNumber(prev);
      if (Object.is(prevParsed, value.lowerLimit ?? null)) return prev;
      setLowerTouched(false);
      return formatted;
    });
  }, [value.lowerLimit]);

  useEffect(() => {
    if (typeof value.upperLimit === "number" && !Number.isFinite(value.upperLimit)) return;
    const formatted = formatNum(value.upperLimit);
    setUpperText((prev) => {
      const prevParsed = parseRawNumber(prev);
      if (Object.is(prevParsed, value.upperLimit ?? null)) return prev;
      setUpperTouched(false);
      return formatted;
    });
  }, [value.upperLimit]);

  const setLimitType = (type: LimitType) => {
    // Clear bounds that do not apply to the newly selected type so hidden fields can never trip validation.
    if (type === "Range") {
      onChange({ ...value, limitType: type, expectedResultText: "" });
    } else if (type === "NotMoreThan") {
      setLowerText("");
      setLowerTouched(false);
      onChange({ ...value, limitType: type, lowerLimit: null, expectedResultText: "" });
    } else if (type === "NotLessThan") {
      setUpperText("");
      setUpperTouched(false);
      onChange({ ...value, limitType: type, upperLimit: null, expectedResultText: "" });
    } else {
      setLowerText("");
      setUpperText("");
      setLowerTouched(false);
      setUpperTouched(false);
      onChange({ ...value, limitType: type, lowerLimit: null, upperLimit: null });
    }
  };

  const handleNumChange = (key: "lowerLimit" | "upperLimit") => (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    if (key === "lowerLimit") {
      setLowerText(raw);
      setLowerTouched(false);
    } else {
      setUpperText(raw);
      setUpperTouched(false);
    }
    const parsed = parseRawNumber(raw);
    if (!Object.is(parsed, value[key] ?? null)) {
      onChange({ ...value, [key]: parsed });
    }
  };

  const handleNumBlur = (key: "lowerLimit" | "upperLimit") => () => {
    if (key === "lowerLimit") {
      setLowerTouched(true);
      const parsed = parseRawNumber(lowerText);
      if (parsed != null && Number.isFinite(parsed)) setLowerText(String(parsed));
      if (!Object.is(parsed, value.lowerLimit ?? null)) {
        onChange({ ...value, lowerLimit: parsed });
      }
    } else {
      setUpperTouched(true);
      const parsed = parseRawNumber(upperText);
      if (parsed != null && Number.isFinite(parsed)) setUpperText(String(parsed));
      if (!Object.is(parsed, value.upperLimit ?? null)) {
        onChange({ ...value, upperLimit: parsed });
      }
    }
  };

  const setText = (key: "expectedResultText" | "unit") => (e: React.ChangeEvent<HTMLInputElement>) => {
    onChange({ ...value, [key]: e.target.value });
  };

  const showLower = limitType === "Range" || limitType === "NotLessThan";
  const showUpper = limitType === "Range" || limitType === "NotMoreThan";
  const lowerInvalid =
    showLower &&
    (lowerTouched || showErrors) &&
    lowerText.trim() !== "" &&
    !Number.isFinite(parseRawNumber(lowerText));
  const upperInvalid =
    showUpper &&
    (upperTouched || showErrors) &&
    upperText.trim() !== "" &&
    !Number.isFinite(parseRawNumber(upperText));
  const numberInvalidText = t("components.limitFields.invalidNumber");

  const rangeOrderWarning =
    limitType === "Range" &&
    typeof value.lowerLimit === "number" &&
    typeof value.upperLimit === "number" &&
    Number.isFinite(value.lowerLimit) &&
    Number.isFinite(value.upperLimit) &&
    value.lowerLimit > value.upperLimit
      ? t("components.limitFields.lowerGtUpper")
      : null;

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 1.25 }}>
      <TextField
        id={`${idPrefix}-limit-type`}
        select
        size="small"
        label={t("components.limitFields.limitType")}
        value={limitType}
        onChange={(e) => setLimitType(e.target.value as LimitType)}
      >
        <MenuItem value="Range">{t("components.limitFields.range")}</MenuItem>
        <MenuItem value="NotMoreThan">{t("components.limitFields.notMoreThan")}</MenuItem>
        <MenuItem value="NotLessThan">{t("components.limitFields.notLessThan")}</MenuItem>
        <MenuItem value="Qualitative">{t("components.limitFields.qualitative")}</MenuItem>
      </TextField>

      <Box sx={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 1.25 }}>
        {showLower && (
          <TextField
            id={`${idPrefix}-lower`}
            size="small"
            type="text"
            label={t("components.limitFields.lower")}
            value={lowerText}
            onChange={handleNumChange("lowerLimit")}
            onBlur={handleNumBlur("lowerLimit")}
            error={lowerInvalid}
            helperText={lowerInvalid ? numberInvalidText : undefined}
            slotProps={{ htmlInput: { inputMode: "decimal" } }}
          />
        )}

        {showUpper && (
          <TextField
            id={`${idPrefix}-upper`}
            size="small"
            type="text"
            label={t("components.limitFields.upper")}
            value={upperText}
            onChange={handleNumChange("upperLimit")}
            onBlur={handleNumBlur("upperLimit")}
            error={upperInvalid}
            helperText={upperInvalid ? numberInvalidText : undefined}
            slotProps={{ htmlInput: { inputMode: "decimal" } }}
          />
        )}

        {limitType === "Qualitative" && (
          <TextField
            id={`${idPrefix}-expected-result-text`}
            size="small"
            label={t("components.limitFields.expectedResultText")}
            value={value.expectedResultText ?? ""}
            onChange={setText("expectedResultText")}
            sx={{ gridColumn: "span 2" }}
          />
        )}

        <TextField
          id={`${idPrefix}-unit`}
          size="small"
          label={t("components.limitFields.unit")}
          placeholder={unitPlaceholder ?? t("components.limitFields.unitPlaceholder")}
          value={value.unit ?? ""}
          onChange={setText("unit")}
        />
      </Box>

      {rangeOrderWarning && (
        <Alert severity="warning" sx={{ mt: 0.5, py: 0 }}>
          {rangeOrderWarning}
        </Alert>
      )}
    </Box>
  );
}

// Labelled Alert / Action / Specification / Unit inputs for CountTest workflows,
// or switches to ChemistryLimitFields when workflowType is not CountTest.
export function LimitFields(props: Props) {
  const { idPrefix, value, onChange, unitRequired, unitPlaceholder, workflowType } = props;
  const { t } = useTranslation();

  if (workflowType && workflowType !== "CountTest") {
    return (
      <ChemistryLimitFields
        idPrefix={idPrefix}
        value={value}
        onChange={onChange}
        unitPlaceholder={unitPlaceholder}
      />
    );
  }

  const set = (k: keyof LimitValues) => (e: React.ChangeEvent<HTMLInputElement>) => onChange({ ...value, [k]: e.target.value });
  const warning = limitOrderWarning(value, t);

  return (
    <Box>
      <Box sx={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 1.25 }}>
        <TextField id={`${idPrefix}-alert`} size="small" label={t("components.limitFields.alert")} value={value.alertLimit} onChange={set("alertLimit")} />
        <TextField id={`${idPrefix}-action`} size="small" label={t("components.limitFields.action")} value={value.actionLimit} onChange={set("actionLimit")} />
        <TextField id={`${idPrefix}-spec`} size="small" label={t("components.limitFields.specification")} value={value.specLimit} onChange={set("specLimit")} />
        <TextField
          id={`${idPrefix}-unit`}
          size="small"
          label={t("components.limitFields.unit")}
          required={unitRequired}
          placeholder={unitPlaceholder}
          value={value.unit}
          onChange={set("unit")}
        />
      </Box>
      {warning && (
        <Alert severity="warning" sx={{ mt: 1, py: 0 }}>
          {warning} {t("components.limitFields.checkValues")}
        </Alert>
      )}
    </Box>
  );
}
