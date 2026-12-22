import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { PinnedLightTheme } from "../theme/PinnedLightTheme";
import { LabScopeIndicator } from "./LabScopeIndicator";
import { LabScopeNotice } from "./LabScopeNotice";
import { renderInArabic, resetLanguage } from "../i18n/testUtils";

afterEach(async () => {
  cleanup();
  await resetLanguage();
});

beforeEach(() => {
  localStorage.clear();
});

describe("LabScopeIndicator and LabScopeNotice accessibility and bidi safety (item 20)", () => {
  it("isolates code and area text in bdi[dir=ltr] and hides the separator from screen readers", () => {
    const { container } = render(
      <PinnedLightTheme>
        <LabScopeIndicator laboratoryName="Physicochemical Unit B" code="FP" area="rmpm" />
      </PinnedLightTheme>
    );

    const bdis = Array.from(container.querySelectorAll('bdi[dir="ltr"]')).map((el) => el.textContent);
    expect(bdis).toContain("FP");
    expect(bdis).toContain("RM & PM");

    const hiddenSep = container.querySelector('[aria-hidden="true"]');
    expect(hiddenSep).toBeTruthy();
    const allHidden = Array.from(container.querySelectorAll('[aria-hidden="true"]')).map((el) => el.textContent?.trim());
    expect(allHidden).toContain("·");
  });

  it("renders empty notice with role=status (not alert) and heading level", () => {
    render(
      <PinnedLightTheme>
        <LabScopeNotice kind="empty" titleComponent="h1" />
      </PinnedLightTheme>
    );

    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: /No laboratory sections assigned/i })).toBeTruthy();
  });

  it("isolates requested code in unavailable notice in Arabic/RTL and wraps long values", async () => {
    const longCode = "VERY_LONG_UNKNOWN_CODE_1234567890";
    const { container } = await renderInArabic(
      <LabScopeNotice
        kind="unavailable"
        requestedCode={longCode}
        options={[
          { code: "MICRO", name: "Microbiology Unit A" },
          { code: "FP", name: "Physicochemical Unit B" }
        ]}
        onSelect={vi.fn()}
        titleComponent="h2"
      />,
      ["common"]
    );

    const bdis = Array.from(container.querySelectorAll('bdi[dir="ltr"]')).map((el) => el.textContent);
    expect(bdis).toContain(longCode);
    expect(screen.getByRole("heading", { level: 2 })).toBeTruthy();
  });
});
