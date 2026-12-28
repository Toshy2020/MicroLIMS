import type { ReactNode } from "react";
import { Box, Typography, useTheme } from "@mui/material";
import { LoginBrandArt } from "../../../pages/LoginBrandArt";
import { useTranslation } from "../../../i18n";
import { Ltr } from "../../../components/Ltr";

const BRAND_PREFIX = "Micro";
const BRAND_SUFFIX = "LIMS";
const APP_VERSION = "v0.1";
const COMPLIANCE_BADGES = ["FDA 21 CFR Part 11", "EU GMP Annex 11"] as const;

// A link on its own line is at least 24 px high (WCAG 2.5.8).
export const SIGN_IN_LINK_SX = { display: "inline-flex", alignItems: "center", justifyContent: "center", minHeight: 24, fontSize: 14 } as const;

/**
 * The frame of every signed-out page. Split screen: a brand panel (40%) saying what the system is, and the
 * page's own content (60%). On a phone the panel shrinks to a short band above it and drops its drawings.
 * The panel is never printed.
 */
export function SignInFrame({ children }: { children: ReactNode }) {
  const { t } = useTranslation("account");
  const chrome = useTheme().custom.chrome;

  return (
    <Box
      component="main"
      sx={{
        minHeight: "calc(100vh - var(--system-banner-height, 0px))",
        display: "grid",
        gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "40% 60%" },
        gridTemplateRows: { xs: "auto 1fr", md: "1fr" },
        bgcolor: "background.paper",
        "@media print": { display: "block" }
      }}
    >
      <Box
        component="section"
        aria-label={t("login.aboutBrandAria")}
        className="no-print"
        sx={{
          position: "relative",
          overflow: "hidden",
          background: chrome.brandBandBg,
          color: "common.white",
          display: "flex",
          flexDirection: "column",
          px: { xs: 2.5, md: 7 },
          pt: { xs: 2.5, md: 6 },
          pb: { xs: 2.25, md: 0 }
        }}
      >
        <Box
          aria-hidden="true"
          sx={{
            position: "absolute", width: 520, height: 520, right: -220, top: -160, borderRadius: "50%",
            background: `radial-gradient(circle, ${chrome.brandBandGlow} 0%, transparent 70%)`
          }}
        />
        <Typography dir="ltr" sx={{ position: "relative", fontSize: { xs: 26, md: 30 }, fontWeight: 700, letterSpacing: 0.5, lineHeight: 1.2 }}>
          {BRAND_PREFIX}<Box component="span" sx={{ fontWeight: 300, color: chrome.brandBandAccent }}>{BRAND_SUFFIX}</Box>
        </Typography>
        <Box sx={{ position: "relative", my: { xs: 0, md: "auto" }, mt: { xs: 1.5 }, pt: { md: 4 } }}>
          <Typography component="h2" sx={{ fontSize: { xs: 18, md: 30 }, fontWeight: 700, lineHeight: 1.2, maxWidth: 420 }}>
            {t("login.brandTagline")}
          </Typography>
          <Typography sx={{ display: { xs: "none", md: "block" }, mt: 1, fontSize: 16, color: chrome.brandBandMuted }}>
            {t("login.brandSubtitle")}
          </Typography>
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, mt: { xs: 1.5, md: 2.75 } }}>
            {COMPLIANCE_BADGES.map((label) => (
              <Box
                key={label}
                component="span"
                sx={{
                  fontSize: 12, fontWeight: 600, px: 1.25, py: 0.5, borderRadius: 5,
                  bgcolor: chrome.brandBandChipBg, border: `1px solid ${chrome.brandBandChipBorder}`
                }}
              >
                <Ltr>{label}</Ltr>
              </Box>
            ))}
          </Box>
        </Box>
        {/* Room for the drawings, so the headline can never sit on them. The
            art keeps the panel's aspect: 290/546 of the panel's 40vw width. */}
        <Box sx={{ display: { xs: "none", md: "block" }, flexShrink: 0, height: "21.3vw", position: "relative" }}>
          <Typography sx={{ position: "absolute", left: 0, bottom: 32, fontSize: 12, color: chrome.brandBandMuted }}>
            <Ltr>{APP_VERSION}</Ltr>
          </Typography>
        </Box>
        <LoginBrandArt
          sx={{
            display: { xs: "none", md: "block" },
            position: "absolute", left: 0, right: 0, bottom: 0, width: "100%", height: "auto",
            color: chrome.brandBandArt, pointerEvents: "none"
          }}
        />
      </Box>

      <Box sx={{ minWidth: 0, display: "flex", alignItems: { xs: "flex-start", md: "center" }, justifyContent: "center", px: { xs: 2.5, md: 3 }, py: { xs: 3.5, md: 5 } }}>
        <Box sx={{ width: "100%", minWidth: 0, maxWidth: 400 }}>{children}</Box>
      </Box>
    </Box>
  );
}
