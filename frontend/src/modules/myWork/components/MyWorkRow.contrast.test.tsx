import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ThemeProvider } from "@mui/material";
import { MemoryRouter } from "react-router-dom";
import { getTheme } from "../../../theme";
import type { MyWorkItem } from "../myWorkTypes";
import { MyWorkRow } from "./MyWorkRow";

vi.mock("../../../services/actionAvailabilityService", () => ({
  actionAvailabilityService: { get: vi.fn().mockResolvedValue([]) }
}));

const luminance = (color: string) => {
  const rgb = color.startsWith("#")
    ? [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))
    : color.match(/[\d.]+/g)!.slice(0, 3).map(Number);
  const [r, g, b] = rgb.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const item: MyWorkItem = {
  key: "k", groupKey: "toPerform", identifier: "SMP-1", title: "Test", urgency: "Today", locked: false,
  target: { type: "test-step", sampleId: 1, testOrderId: 1 }, actions: ["release"], lab: "MICRO",
  sectionName: "Microbiology"
};

const show = (mode: "light" | "dark", row: MyWorkItem) => {
  const theme = getTheme(mode);
  render(
    <ThemeProvider theme={theme}>
      <MemoryRouter>
        <MyWorkRow item={row} timeZoneId="UTC" onTake={() => {}} onRelease={() => {}} />
      </MemoryRouter>
    </ThemeProvider>
  );
  return theme;
};

afterEach(cleanup);

describe("MyWorkRow legibility", () => {
  it.each(["light", "dark"] as const)("has a Release label of at least 4.5:1 (%s)", (mode) => {
    const theme = show(mode, item);
    const color = getComputedStyle(screen.getByRole("button", { name: "Release" })).color;
    expect(ratio(color, theme.palette.background.paper)).toBeGreaterThanOrEqual(4.5);
  });

  it("never breaks the word Locked and lines wrapped details up at the start", () => {
    show("light", { ...item, locked: true, actions: [], lockReason: "You performed this test" });
    expect(getComputedStyle(screen.getByText("Locked")).whiteSpace).toBe("nowrap");
    // Spacing by gap, not by a left margin that would indent a wrapped line.
    expect(getComputedStyle(screen.getByText("Microbiology").parentElement!).gap).not.toBe("");
  });
});
