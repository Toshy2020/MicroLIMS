import { afterEach, describe, expect, it } from "vitest";
import { cleanup, screen } from "@testing-library/react";
import { renderInArabic, resetLanguage } from "../../../../i18n/testUtils";
import { MaterialKpiCards } from "./MaterialKpiCards";

describe("MaterialKpiCards in Arabic", () => {
  afterEach(async () => {
    cleanup();
    await resetLanguage();
  });

  it("shows the stock tiles in Arabic and marks the selected one as filtered", async () => {
    await renderInArabic(<MaterialKpiCards items={[]} activeFilter="low" onFilterSelect={() => {}} />, ["common", "inventory"]);
    expect(screen.getByRole("button", { name: /^إجمالي العناصر/ })).toBeTruthy();
    // The "Out of stock" tile went with W5-3.7a; the new tiles have no Arabic yet (translation batch).
    expect(screen.getByRole("button", { name: /^مخزون منخفض/, pressed: true })).toBeTruthy();
  });
});
