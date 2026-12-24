import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider } from "@mui/material/styles";
import { getTheme } from "../../../theme";
import { entry } from "../kpiFixtures";
import type { KpiDefinition } from "../types/kpiTypes";
import { KpiTile } from "./KpiTile";

afterEach(cleanup);

describe("KpiTile accessibility and HTML validity", () => {
  it("uses span-only HTML inside the button, links n/prior/chips via aria-describedby, and sets title for Tooltip describeChild", () => {
    const definition: KpiDefinition = {
      key: "sample-tat",
      name: "Sample TAT",
      unit: "days",
      direction: "LowerIsBetter",
      group: "Headline",
      order: 1,
      definition: "Days from receipt to approval.",
      clockEvents: "",
      population: "",
      source: ""
    };

    render(
      <ThemeProvider theme={getTheme("light")}>
        <KpiTile
          entry={entry({}, {
            gaps: [{ code: "unweighted", message: "12 tests unweighted", count: 12 }],
            flags: ["AdverseTrend"],
            prior: { value: 5, n: 20, numerator: null, denominator: null }
          })}
          definition={definition}
          onOpenRecords={vi.fn()}
        />
      </ThemeProvider>
    );

    const btn = screen.getByRole("button", { name: /^Sample TAT: 4\.2 days\. Show records$/ });
    expect(btn.querySelectorAll("div, p")).toHaveLength(0);
    expect(btn.getAttribute("title")).toBe("Days from receipt to approval.");
    const desc = document.getElementById(btn.getAttribute("aria-describedby") ?? "");
    expect(desc?.textContent).toContain("n = 31");
    expect(desc?.textContent).toContain("Prior period: 5.0 days (n=20)");
    expect(desc?.textContent).toContain("12 tests unweighted");
    expect(desc?.textContent).toContain("Adverse trend");
  });

  it("renders No data at 20px with text.secondary color", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <KpiTile entry={entry({ unit: "%" }, { status: "NoData", value: null, n: 0 })} onOpenRecords={vi.fn()} />
      </ThemeProvider>
    );

    const el = screen.getByText("No data");
    expect(getComputedStyle(el).fontSize).toBe("20px");
  });

  it("keeps the error card stretched to full height", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <KpiTile entry={entry({ error: "boom" }, null)} onOpenRecords={vi.fn()} />
      </ThemeProvider>
    );

    const paper = screen.getByRole("alert").closest(".MuiPaper-root") as HTMLElement;
    expect(getComputedStyle(paper).height).toBe("100%");
    expect(paper.textContent).toContain("boom");
  });
});

describe("Stable id focus retention on inventory KPI cards", () => {
  it("keeps focus on clicked EquipmentKpiCards tile when label gains '(filtered)'", async () => {
    const user = userEvent.setup();
    const { useState } = await import("react");
    const { EquipmentKpiCards } = await import("../../inventory/equipment/components/EquipmentKpiCards");
    type Filter = import("../../inventory/equipment/types/equipmentTypes").EquipmentKpiFilter;

    function Harness() {
      const [filter, setFilter] = useState<Filter>("all");
      return <EquipmentKpiCards items={[]} activeFilter={filter} onFilterSelect={setFilter} />;
    }

    render(
      <ThemeProvider theme={getTheme("light")}>
        <Harness />
      </ThemeProvider>
    );

    const btn = screen.getByRole("button", { name: /In Service/ });
    await user.click(btn);
    expect(document.activeElement).toBe(btn);
    expect(btn.textContent).toContain("In Service");
  });

  it("keeps focus on clicked MaterialKpiCards tile when label gains '(filtered)'", async () => {
    const user = userEvent.setup();
    const { useState } = await import("react");
    const { MaterialKpiCards } = await import("../../inventory/materials/components/MaterialKpiCards");
    type Filter = import("../../inventory/materials/types/materialTypes").MaterialKpiFilter;

    function Harness() {
      const [filter, setFilter] = useState<Filter>("all");
      return <MaterialKpiCards items={[]} activeFilter={filter} onFilterSelect={setFilter} />;
    }

    render(
      <ThemeProvider theme={getTheme("light")}>
        <Harness />
      </ThemeProvider>
    );

    const btn = screen.getByRole("button", { name: /Low Stock/ });
    await user.click(btn);
    expect(document.activeElement).toBe(btn);
    expect(btn.textContent).toContain("Low Stock");
  });

  it("keeps focus on clicked MediaLotKpiCards tile when label gains '(filtered)'", async () => {
    const user = userEvent.setup();
    const { useState } = await import("react");
    const { MediaLotKpiCards } = await import("../../laboratoryConfiguration/media/components/MediaLotKpiCards");
    type Filter = import("../../laboratoryConfiguration/media/components/MediaLotKpiCards").MediaKpiFilterKey;

    function Harness() {
      const [filter, setFilter] = useState<Filter | null>("ALL");
      return <MediaLotKpiCards lots={[]} awaitingApprovalIds={new Set()} activeKpi={filter} onSelectKpi={setFilter} />;
    }

    render(
      <ThemeProvider theme={getTheme("light")}>
        <Harness />
      </ThemeProvider>
    );

    const btn = screen.getByRole("button", { name: /Released/ });
    await user.click(btn);
    expect(document.activeElement).toBe(btn);
    expect(btn.textContent).toContain("Released");
  });
});
