import { printFontFamily } from "../theme/palette";
import { PrintTypography } from "../theme/PrintTypography";
import { printTokens } from "../theme/printTokens";
import React from "react";
import { Box, Typography } from "@mui/material";
import { EnglishScope } from "../i18n/EnglishOnly";
import { formatDateTimeWithTimeZone } from "../utils/formatDate";

export interface PrintColumn<T> {
  label: string;
  render: (row: T) => React.ReactNode;
}

interface PrintableTableProps<T> {
  title: string;
  subtitle?: string;
  columns: PrintColumn<T>[];
  rows: T[];
  getRowId: (row: T) => string | number;
}

// Printed records are English and left-to-right for every user, whatever the interface language
// (the app stays as it is; only this block is English). Column renders that format dates must
// pass { english: true } to the date helpers.
// Invisible on screen (see .print-only in index.html), rendered only
// inside the browser print dialog. Kept separate from the interactive
// on-screen table so the printed page always reflects the full dataset
// even while the screen shows a paginated/scrollable view.
export function PrintableTable<T>({ title, subtitle, columns, rows, getRowId }: PrintableTableProps<T>) {
  return (
    <PrintTypography>
    <Box component={EnglishScope} className="print-only" sx={{ fontFamily: printFontFamily }}>
    <Box
      sx={{
        p: 0,
        m: 0,
        width: "100%",
        fontFamily: "'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
        color: printTokens.tableInk
      }}
    >
      {/* Report Header */}
      <Box sx={{ mb: 2, pb: 1.5, borderBottom: `2px solid ${printTokens.tableRule}` }}>
        <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", mb: 0.5 }}>
          <Typography sx={{ fontSize: "16pt", fontWeight: 800, color: printTokens.tableInk, letterSpacing: "-0.5px" }}>
            MicroLIMS
          </Typography>
          <Typography sx={{ fontSize: "9pt", color: printTokens.tableMutedInk }}>
            Printed: {formatDateTimeWithTimeZone(new Date(), { english: true })}
          </Typography>
        </Box>
        <Typography sx={{ fontSize: "13pt", fontWeight: 700, color: printTokens.tableBodyInk, mb: 0.25 }}>
          {title}
        </Typography>
        {subtitle && (
          <Typography sx={{ fontSize: "9.5pt", color: printTokens.tableSecondaryInk }}>
            {subtitle}
          </Typography>
        )}
        <Typography sx={{ fontSize: "8.5pt", color: printTokens.tableMutedInk, mt: 0.5 }}>
          Total Records: {rows.length}
        </Typography>
      </Box>

      {/* Full-width table */}
      <table
        style={{
          width: "100%",
          borderCollapse: "collapse",
          fontSize: "8.5pt",
          textAlign: "left"
        }}
      >
        <thead>
          <tr style={{ backgroundColor: printTokens.tableHeaderFill }}>
            {columns.map((c) => (
              <th
                key={c.label}
                style={{
                  border: `1px solid ${printTokens.tableHeaderBorder}`,
                  padding: "5px 7px",
                  fontWeight: 700,
                  color: printTokens.tableInk,
                  whiteSpace: "nowrap"
                }}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={getRowId(row)} style={{ pageBreakInside: "avoid", breakInside: "avoid" }}>
              {columns.map((c) => (
                <td
                  key={c.label}
                  style={{
                    border: `1px solid ${printTokens.tableCellBorder}`,
                    padding: "4px 7px",
                    color: printTokens.tableBodyInk,
                    verticalAlign: "top"
                  }}
                >
                  {c.render(row)}
                </td>
              ))}
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td
                colSpan={columns.length}
                style={{
                  border: `1px solid ${printTokens.tableCellBorder}`,
                  padding: "16px",
                  textAlign: "center",
                  color: printTokens.tableMutedInk
                }}
              >
                No records available for print.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </Box>
    </Box>
    </PrintTypography>
  );
}
