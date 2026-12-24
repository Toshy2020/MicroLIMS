import { useEffect, useRef } from "react";
import { Box, useMediaQuery, useTheme } from "@mui/material";
import type { BoxProps } from "@mui/material";
import { keyframes } from "@mui/material/styles";

const PANEL_WIDTH = 420;

const slideIn = keyframes`
  from { transform: translateX(24px); opacity: 0; }
  to { transform: translateX(0); opacity: 1; }
`;

// The place the help panel takes: a column beside the page, or over it on a
// phone. There, what it covers is made inert so the keyboard cannot reach it.
export function HelpPanelFrame({ slide = false, children, ...props }: BoxProps & { slide?: boolean }) {
  const theme = useTheme();
  const covers = useMediaQuery(theme.breakpoints.down("md"));
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!covers) return;
    const made: Element[] = [];
    for (let el = ref.current?.previousElementSibling; el; el = el.previousElementSibling) {
      if (el.hasAttribute("inert")) continue;
      el.setAttribute("inert", "");
      made.push(el);
    }
    return () => made.forEach((el) => el.removeAttribute("inert"));
  }, [covers]);

  return (
    <Box
      {...props}
      ref={ref}
      sx={{
        position: { xs: "absolute", md: "static" },
        inset: { xs: 0, md: "auto" },
        zIndex: { xs: theme.zIndex.drawer + 1, md: "auto" },
        flex: { md: `0 0 ${PANEL_WIDTH}px` },
        width: { xs: "100%", md: PANEL_WIDTH },
        height: "100%",
        display: "flex",
        flexDirection: "column",
        bgcolor: "background.paper",
        color: "text.primary",
        borderInlineStartStyle: "solid",
        borderInlineStartWidth: { xs: 0, md: 1 },
        borderColor: "divider",
        animation: slide ? `${slideIn} 180ms ease-out` : "none"
      }}
    >
      {children}
    </Box>
  );
}
