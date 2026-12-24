import { describe, expect, it } from "vitest";
import { getTheme } from "./index";

// Stable fingerprint of a theme: every key and value, functions reduced to a marker.
async function fingerprint(value: unknown): Promise<string> {
  const json = JSON.stringify(value, (key, v) => {
    if (typeof v === "function") return "[fn]";
    // The bench flag is the only addition the bench work makes to the theme.
    if (key === "bench") return undefined;
    return v;
  });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(json));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

const EXPECTED_FONT_FAMILY = "'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
const EXPECTED_HEADINGS = {
  h1: { fontSize: "1.5rem", fontWeight: 600 },
  h2: { fontSize: "1.125rem", fontWeight: 600 },
  h3: { fontSize: "1rem", fontWeight: 600 }
};

const EXPECTED_MODES = [
  {
    mode: "light" as const,
    bench: false,
    surface: { sunken: "#EEF1F4", raised: "#FFFFFF" },
    border: { subtle: "#E3E7EB", strong: "#788491" },
    focus: { color: "#7b2d8e", width: 2, offset: 2 },
    tableHeaderBg: "#F4F6F8",
    hash: "126c10455a7c183eb5f58e164279c5c2dd8f3364e124ee3f50d9b7e40022d1bb"
  },
  {
    mode: "dark" as const,
    bench: false,
    surface: { sunken: "#0F1217", raised: "#212733" },
    border: { subtle: "#2C333E", strong: "#77869A" },
    focus: { color: "#c084c8", width: 2, offset: 2 },
    tableHeaderBg: "#0F1217",
    hash: "f7253b91b5d2b046e6bb86651ee02f2ab421e4625e5db5409576812c8e481db8"
  },
  {
    mode: "light" as const,
    bench: true,
    surface: { sunken: "#EEF1F4", raised: "#FFFFFF" },
    border: { subtle: "#E3E7EB", strong: "#788491" },
    focus: { color: "#7b2d8e", width: 2, offset: 2 },
    tableHeaderBg: "#F4F6F8",
    hash: "3eeb784069ac8c19e793661afe9ca8159c1aeb1fb83d0697328eadb9fb6b891a"
  },
  {
    mode: "dark" as const,
    bench: true,
    surface: { sunken: "#0F1217", raised: "#212733" },
    border: { subtle: "#2C333E", strong: "#77869A" },
    focus: { color: "#c084c8", width: 2, offset: 2 },
    tableHeaderBg: "#0F1217",
    hash: "e5b84cd964eef29a27d8bac4ac3f2119f866a66b8d528f5df40eb5bcadb91258"
  }
];

describe("getTheme pins", () => {
  it.each(EXPECTED_MODES)(
    "pins $mode (bench=$bench) tokens, typography, focus rule, and full fingerprint",
    async ({ mode, bench, surface, border, focus, tableHeaderBg, hash }) => {
      const theme = getTheme(mode, bench);
      expect(theme.custom.surface).toEqual(surface);
      expect(theme.custom.border).toEqual(border);
      expect(theme.custom.focus).toEqual(focus);
      expect(theme.custom.chrome.tableHeaderBg).toBe(tableHeaderBg);
      expect(theme.typography.fontFamily).toBe(EXPECTED_FONT_FAMILY);
      expect(theme.typography.h1).toMatchObject(EXPECTED_HEADINGS.h1);
      expect(theme.typography.h2).toMatchObject(EXPECTED_HEADINGS.h2);
      expect(theme.typography.h3).toMatchObject(EXPECTED_HEADINGS.h3);

      const overrides = theme.components?.MuiCssBaseline?.styleOverrides;
      const focusRule = typeof overrides === "object" && overrides !== null
        ? (overrides as Record<string, unknown>)["*:focus-visible"]
        : undefined;
      expect(focusRule).toEqual({
        outline: `${theme.custom.focus.width}px solid ${theme.custom.focus.color}`,
        outlineOffset: `${theme.custom.focus.offset}px`
      });
      expect(focusRule).toEqual({
        outline: `${focus.width}px solid ${focus.color}`,
        outlineOffset: `${focus.offset}px`
      });

      expect(await fingerprint(theme)).toBe(hash);
    }
  );
});
