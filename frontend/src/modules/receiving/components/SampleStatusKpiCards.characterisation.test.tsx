import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider } from "@mui/material/styles";
import { getTheme } from "../../../theme";
import { SampleStatusKpiCards, type WorkloadFilterKey } from "./SampleStatusKpiCards";

afterEach(cleanup);

const COUNTS: Record<WorkloadFilterKey, number> = {
  needsPreparation: 4,
  readyToRead: 2,
  awaitingReview: 7,
  overdue: 1,
  mine: 5,
  unassigned: 3
};

const EXPECTED_TABS = [
  { label: "All samples", value: "22", hint: "Every sample in this laboratory" },
  { label: "Needs Preparation", value: "4", hint: "Preparation not yet signed off", key: "needsPreparation" as const },
  { label: "Ready to Read", value: "2", hint: "Incubation complete, awaiting result entry", key: "readyToRead" as const },
  { label: "Awaiting Review", value: "7", hint: "All tests complete, awaiting reviewer", key: "awaitingReview" as const },
  { label: "Overdue", value: "1", hint: "Open more than 24 hours after receipt", key: "overdue" as const },
  { label: "Assigned to Me", value: "5", hint: "Samples with a test assigned to you", key: "mine" as const },
  { label: "Unassigned", value: "3", hint: "No analyst assigned yet", key: "unassigned" as const }
];

describe("SampleStatusKpiCards characterization", () => {
  it("renders nav landmark with exact scoped values, hints, accessible names, and no 'Filtering' text", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <SampleStatusKpiCards
          counts={COUNTS}
          activeKey={null}
          onSelect={vi.fn()}
          onClear={vi.fn()}
          allCount={22}
          canAssignAnalyst
        />
      </ThemeProvider>
    );

    const nav = screen.getByRole("navigation", { name: "Work queues" });
    const buttons = within(nav).getAllByRole("button");
    expect(buttons).toHaveLength(7);

    EXPECTED_TABS.forEach((tab, idx) => {
      const btn = buttons[idx];
      expect(within(btn).getByText(tab.label)).toBeTruthy();
      expect(within(btn).getByText(tab.value)).toBeTruthy();
      const expectedName = `${tab.label}: ${tab.value}. ${tab.hint}`;
      expect(btn.getAttribute("aria-label")).toBe(expectedName);
      expect(btn.getAttribute("aria-label")).not.toContain("Filtering");
      // Hint is in the accessible name; do not also attach a native title description.
      expect(btn.getAttribute("title")).toBeNull();
      expect(btn.getAttribute("aria-pressed")).toBe(idx === 0 ? "true" : "false");
    });
  });

  it("hides Unassigned when canAssignAnalyst is false, omits All samples without onClear, and unpresses All when a queue is chosen", () => {
    const { rerender } = render(
      <ThemeProvider theme={getTheme("light")}>
        <SampleStatusKpiCards
          counts={COUNTS}
          activeKey="readyToRead"
          onSelect={vi.fn()}
          onClear={vi.fn()}
          allCount={22}
          canAssignAnalyst
        />
      </ThemeProvider>
    );

    const allBtn = within(screen.getByRole("navigation")).getByRole("button", { name: /^All samples:/ });
    const readyBtn = within(screen.getByRole("navigation")).getByRole("button", { name: /^Ready to Read:/ });
    expect(allBtn.getAttribute("aria-pressed")).toBe("false");
    expect(allBtn.getAttribute("aria-label")).not.toContain("Filtering");
    expect(readyBtn.getAttribute("aria-pressed")).toBe("true");
    expect(readyBtn.getAttribute("aria-label")).not.toContain("Filtering");

    rerender(
      <ThemeProvider theme={getTheme("light")}>
        <SampleStatusKpiCards
          counts={COUNTS}
          activeKey="readyToRead"
          onSelect={vi.fn()}
          canAssignAnalyst={false}
        />
      </ThemeProvider>
    );

    const buttons = within(screen.getByRole("navigation")).getAllByRole("button");
    expect(buttons).toHaveLength(5);
    expect(buttons.map((b) => b.textContent)).toEqual([
      "4Needs Preparation",
      "2Ready to Read",
      "7Awaiting Review",
      "1Overdue",
      "5Assigned to Me"
    ]);
    expect(buttons[1].getAttribute("aria-pressed")).toBe("true");
    expect(buttons[0].getAttribute("aria-pressed")).toBe("false");
  });

  it("shows non-breaking space blank rather than 0 when counts or allCount are null", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <SampleStatusKpiCards
          counts={null}
          activeKey={null}
          onSelect={vi.fn()}
          onClear={vi.fn()}
          allCount={null}
          canAssignAnalyst
        />
      </ThemeProvider>
    );

    const nav = screen.getByRole("navigation");
    const buttons = within(nav).getAllByRole("button");
    expect(buttons).toHaveLength(7);
    expect(nav.textContent).not.toContain("0");
    buttons.forEach((btn, idx) => {
      expect(btn.getAttribute("aria-label")).toBe(`${EXPECTED_TABS[idx].label}. ${EXPECTED_TABS[idx].hint}`);
    });
  });

  it("calls onClear for All samples, onSelect for all six queue tabs, and keeps All pressed on deep-link keys", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onClear = vi.fn();
    render(
      <ThemeProvider theme={getTheme("light")}>
        <SampleStatusKpiCards
          counts={COUNTS}
          activeKey="reviewOverdue"
          onSelect={onSelect}
          onClear={onClear}
          allCount={15}
          canAssignAnalyst
        />
      </ThemeProvider>
    );

    const buttons = within(screen.getByRole("navigation")).getAllByRole("button");
    expect(buttons[0].getAttribute("aria-pressed")).toBe("true");

    await user.click(buttons[0]);
    expect(onClear).toHaveBeenCalledTimes(1);

    for (let i = 1; i < EXPECTED_TABS.length; i += 1) {
      await user.click(buttons[i]);
      expect(onSelect).toHaveBeenCalledWith(EXPECTED_TABS[i].key);
    }
    expect(onSelect).toHaveBeenCalledTimes(6);
  });
});
