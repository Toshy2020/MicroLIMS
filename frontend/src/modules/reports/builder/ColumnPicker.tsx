import { useState } from "react";
import { Box, Button, Stack } from "@mui/material";
import { visuallyHidden } from "@mui/utils";
import { useTranslation } from "../../../i18n";
import { BuilderSelect, editorRow } from "./BuilderSelect";
import type { ReportField } from "./reportBuilderService";

const endSx = { "&[aria-disabled=true]": { opacity: 0.5, cursor: "default" } };

export function ColumnPicker({ columns, fields, onChange, disabled }: {
  columns: string[];
  fields: ReportField[];
  onChange: (columns: string[]) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation("reports");
  const [candidate, setCandidate] = useState("");
  const [moved, setMoved] = useState("");
  const available = fields.filter(field => !columns.includes(field.key));
  const next = available.find(field => field.key === candidate)?.key ?? "";

  // At either end the button stays focusable (aria-disabled) and ignores the
  // click, so keyboard focus is never dropped to the body after a move.
  function move(index: number, offset: number, label: string) {
    if (index + offset < 0 || index + offset >= columns.length) return;
    setMoved(t("builder.movedTo", { field: label, position: index + offset + 1 }));
    const changed = [...columns];
    [changed[index], changed[index + offset]] = [changed[index + offset], changed[index]];
    onChange(changed);
  }

  return (
    <>
      <Box role="status" aria-live="polite" sx={visuallyHidden}>{moved}</Box>
      <Box component="ol" sx={{ my: 0, pl: 3 }}>
        {columns.map((key, index) => {
          const label = fields.find(field => field.key === key)?.label ?? key;
          return (
            <Box component="li" key={key}>
              <Stack direction="row" sx={editorRow}>
                <span>{label}</span>
                {!disabled && <>
                  <Button sx={endSx} aria-disabled={index === 0} onClick={() => move(index, -1, label)}
                    aria-label={t("builder.moveUpField", { field: label })}>{t("builder.moveUp")}</Button>
                  <Button sx={endSx} aria-disabled={index === columns.length - 1} onClick={() => move(index, 1, label)}
                    aria-label={t("builder.moveDownField", { field: label })}>{t("builder.moveDown")}</Button>
                  <Button onClick={() => onChange(columns.filter(column => column !== key))}
                    aria-label={t("builder.removeField", { field: label })}>{t("builder.remove")}</Button>
                </>}
              </Stack>
            </Box>
          );
        })}
      </Box>
      {!disabled && <Stack direction="row" sx={editorRow}>
        <BuilderSelect label={t("builder.column")} value={next} onChange={setCandidate}>
          <option value="">{t("builder.chooseField")}</option>
          {available.map(field => <option key={field.key} value={field.key}>{field.label}</option>)}
        </BuilderSelect>
        <Button disabled={!next || columns.length >= 50} onClick={() => onChange([...columns, next])}>
          {t("builder.addColumn")}
        </Button>
      </Stack>}
    </>
  );
}
