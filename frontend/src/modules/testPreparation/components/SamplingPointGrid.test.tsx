import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ThemeProvider } from "@mui/material";
import { getTheme } from "../../../theme";
import { contrastRatio, parseColor } from "../../../theme/contrast/colors";
import { SamplingPointGrid } from "./SamplingPointGrid";

afterEach(cleanup);

describe("SamplingPointGrid: reasons on a card that cannot be chosen", () => {
  it.each(["light", "dark"] as const)("keeps them at 4.5:1 or more in the %s theme", (mode) => {
    render(
      <ThemeProvider theme={getTheme(mode)}>
        <SamplingPointGrid
          items={[{ id: 1, title: "Hopper", assignedTests: ["PH"], disabled: true, tests: [{ code: "PH", blockedReason: "Not ticked" }] }]}
          selectedIds={{}}
          onToggle={vi.fn()}
          onSelectAll={vi.fn()}
          onConfirm={vi.fn()}
        />
      </ThemeProvider>
    );

    const reason = screen.getByText("Not ticked");
    const card = reason.closest(".MuiCard-root")!;
    const background = parseColor(getComputedStyle(card).backgroundColor);
    expect(background.a).toBe(1);
    const ratio = contrastRatio(parseColor(getComputedStyle(reason.parentElement!).color), background);
    console.info(`${mode}: ${ratio.toFixed(2)}:1`);
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  });
});
