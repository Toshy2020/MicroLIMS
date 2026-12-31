import { useState, type ReactElement } from "react";
import { Box, Tooltip } from "@mui/material";

// The full item name in a tooltip, only when the field is too narrow to show it.
export function ItemName({ name, children }: { name: string; children: ReactElement }) {
  const [cut, setCut] = useState(false);
  const measure = (root: HTMLElement) => {
    const input = root.querySelector("input");
    setCut(Boolean(input && input.scrollWidth > input.clientWidth));
  };
  return (
    <Tooltip title={cut ? name : ""} describeChild>
      <Box onMouseEnter={(e) => measure(e.currentTarget)} onFocus={(e) => measure(e.currentTarget)}>{children}</Box>
    </Tooltip>
  );
}
