import { useState } from "react";
import { Box, Button, Table, TableBody, TableCell, TableHead, TableRow, Typography, useMediaQuery, useTheme } from "@mui/material";
import type { Theme } from "@mui/material";
import { visuallyHidden } from "@mui/utils";
import { Ltr } from "../../../components/Ltr";
import { computeAuditDiff, recorded } from "../utils/auditDiffUtils";
import type { FieldChange } from "../utils/auditDiffUtils";
import { monospaceFontFamily } from "../../../theme/palette";
import { tableHeadSx } from "../../../theme";
import { useTranslation } from "../../../i18n";

interface Props {
  action: string;
  previousValue: string | null;
  newValue: string | null;
  entityName?: string;
  compact?: boolean;
  maxCompactItems?: number;
  onViewAll?: () => void;
}

const valueSx = { overflowWrap: "anywhere", whiteSpace: "pre-wrap" } as const;
const mutedSx = { color: "text.secondary", fontStyle: "italic" } as const;

function FieldName({ change }: { change: FieldChange }) {
  return (
    <>
      {change.label}
      {change.showKey && (
        <>
          {" "}
          <Box component="span" sx={{ fontFamily: monospaceFontFamily, fontSize: 12 }}><Ltr>{`(${change.key})`}</Ltr></Box>
        </>
      )}
    </>
  );
}

// "no value" and "empty text" are words of ours, not recorded text: they look different.
function Value({ text, stored, strong }: { text: string; stored: unknown; strong?: boolean }) {
  return (
    <Box component="span" dir="auto" sx={{ ...valueSx, ...(recorded(stored) ? { fontWeight: strong ? 600 : 400 } : mutedSx) }}>
      {text}
    </Box>
  );
}

// The recorded values of one audit entry: Field / Before / After, or Field / Value when only one side exists.
export function AuditDiffViewer({
  action,
  previousValue,
  newValue,
  entityName,
  compact = false,
  maxCompactItems = 2,
  onViewAll
}: Props) {
  const { t } = useTranslation("auditSearch");
  const rtl = useTheme().direction === "rtl";
  const phone = useMediaQuery((theme: Theme) => theme.breakpoints.down("sm"));
  const [emptyShown, setEmptyShown] = useState(false);
  const { kind, changes, empty, skippedKeys } = computeAuditDiff(action, previousValue, newValue, entityName, t);

  if (empty !== null) {
    return (
      <Typography variant="body2" sx={{ color: "text.secondary" }}>
        {empty === "noValues"
          ? t("diff.noValues")
          : empty === "bookkeeping"
            ? t("diff.bookkeepingOnly", { fields: skippedKeys.join(", ") })
            : t("diff.noChanges")}
      </Typography>
    );
  }

  const oneSided = kind !== "changed";
  const side = (c: FieldChange) =>
    kind === "deleted" ? { text: c.oldDisplay, stored: c.oldVal } : { text: c.newDisplay, stored: c.newVal };
  const filled = oneSided ? changes.filter((c) => recorded(side(c).stored)) : changes;
  // With nothing filled the empty fields are the content, so they are not folded away.
  const main = filled.length ? filled : changes;
  const emptyFields = filled.length ? changes.length - filled.length : 0;

  if (compact) {
    const visible = main.slice(0, maxCompactItems);
    const extra = main.length - visible.length;
    return (
      <Box sx={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 0.25 }}>
        {visible.map((c) => (
          <Box key={c.key} sx={{ overflowWrap: "anywhere" }}>
            <Box component="span" sx={{ color: "text.secondary" }}><FieldName change={c} />:</Box>{" "}
            {c.hidden ? (
              <Box component="span" sx={mutedSx}>{t("diff.hiddenValue")}</Box>
            ) : oneSided ? (
              <Value {...side(c)} />
            ) : (
              <>
                <Value text={c.oldDisplay} stored={c.oldVal} />
                <Box
                  component="span"
                  aria-hidden="true"
                  sx={{ color: "text.secondary", mx: 0.75 }}
                  style={{ display: "inline-block", transform: rtl ? "scaleX(-1)" : undefined }}
                >
                  {t("diff.arrow")}
                </Box>
                <Box component="span" sx={visuallyHidden}>{` ${t("diff.changedTo")} `}</Box>
                <Value text={c.newDisplay} stored={c.newVal} strong />
              </>
            )}
          </Box>
        ))}
        {(extra > 0 || emptyFields > 0) && (
          <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: 1 }}>
            {extra > 0 && (
              <Button
                size="small"
                variant="text"
                onClick={(e) => {
                  e.stopPropagation();
                  onViewAll?.();
                }}
                sx={{ px: 0.5, py: 0, minWidth: 0, minHeight: 24 }}
              >
                {t(oneSided ? "diff.moreValues" : "diff.moreChanges", { count: extra })}
              </Button>
            )}
            {emptyFields > 0 && (
              <Box component="span" sx={{ color: "text.secondary" }}>{t("diff.emptyCount", { count: emptyFields })}</Box>
            )}
          </Box>
        )}
      </Box>
    );
  }

  const rows = emptyShown ? [...main, ...changes.filter((c) => !main.includes(c))] : main;
  const valueLabel = t(kind === "deleted" ? "diff.deletedValue" : "diff.value");

  const table = phone ? (
    <Box component="dl" sx={{ m: 0 }}>
      {rows.map((c) => (
        <Box key={c.key} sx={{ py: 1, borderTop: 1, borderColor: "divider" }}>
          <Typography component="dt" variant="body2" sx={{ fontWeight: 600 }}><FieldName change={c} /></Typography>
          {c.hidden ? (
            <Typography component="dd" variant="body2" sx={{ m: 0, ...mutedSx }}>{t("diff.hiddenValue")}</Typography>
          ) : (
            (oneSided
              ? [{ label: valueLabel, ...side(c), strong: true }]
              : [
                  { label: t("diff.before"), text: c.oldDisplay, stored: c.oldVal, strong: false },
                  { label: t("diff.after"), text: c.newDisplay, stored: c.newVal, strong: true }
                ]
            ).map((v) => (
              <Typography
                key={v.label}
                component="dd"
                variant="body2"
                sx={{ m: 0, display: "flex", flexWrap: "wrap", columnGap: 1, rowGap: 0.25, alignItems: "baseline" }}
              >
                <Box component="span" sx={{ color: "text.secondary", flex: "0 0 auto", minWidth: "5.5em", maxWidth: "100%", overflowWrap: "anywhere" }}>
                  {v.label}{" "}
                </Box>
                <Box component="span" sx={{ flex: "1 1 8em", minWidth: 0 }}>
                  <Value text={v.text} stored={v.stored} strong={v.strong} />
                </Box>
              </Typography>
            ))
          )}
        </Box>
      ))}
    </Box>
  ) : (
    <Table size="small" aria-label={t("diff.tableAria")} sx={{ tableLayout: "fixed", "& td, & th": { verticalAlign: "top" } }}>
      <TableHead sx={tableHeadSx}>
        <TableRow>
          <TableCell sx={{ width: "30%" }}>{t("diff.field")}</TableCell>
          {oneSided ? (
            <TableCell>{valueLabel}</TableCell>
          ) : (
            <>
              <TableCell>{t("diff.before")}</TableCell>
              <TableCell>{t("diff.after")}</TableCell>
            </>
          )}
        </TableRow>
      </TableHead>
      <TableBody>
        {rows.map((c) => (
          <TableRow key={c.key}>
            <TableCell component="th" scope="row" sx={{ color: "text.secondary", fontWeight: 400, overflowWrap: "anywhere" }}>
              <FieldName change={c} />
            </TableCell>
            {c.hidden ? (
              <TableCell colSpan={oneSided ? 1 : 2} sx={mutedSx}>{t("diff.hiddenValue")}</TableCell>
            ) : oneSided ? (
              <TableCell><Value {...side(c)} strong /></TableCell>
            ) : (
              <>
                <TableCell><Value text={c.oldDisplay} stored={c.oldVal} /></TableCell>
                <TableCell><Value text={c.newDisplay} stored={c.newVal} strong /></TableCell>
              </>
            )}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );

  return (
    <Box>
      {table}
      {emptyFields > 0 && (
        <Button size="small" variant="text" aria-expanded={emptyShown} onClick={() => setEmptyShown((v) => !v)} sx={{ mt: 0.5 }}>
          {t(emptyShown ? "diff.hideEmpty" : "diff.showEmpty", { count: emptyFields })}
        </Button>
      )}
    </Box>
  );
}
