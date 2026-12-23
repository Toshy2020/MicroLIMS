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

describe("SampleStatusKpiCards characterization", () => {
  it("renders nav landmark with exact labels, values, and order when canAssignAnalyst is true", () => {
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

    const nav = screen.getByRole("navigation", { name: /work queue/i });
    const buttons = within(nav).getAllByRole("button");
    expect(buttons).toHaveLength(7);
    expect(buttons.map((b) => b.textContent)).toEqual([
      "22All samples",
      "4Needs Preparation",
      "2Ready to Read",
      "7Awaiting Review",
      "1Overdue",
      "5Assigned to Me",
      "3Unassigned"
    ]);
    expect(buttons[0].getAttribute("aria-pressed")).toBe("true");
    for (let i = 1; i < buttons.length; i += 1) {
      expect(buttons[i].getAttribute("aria-pressed")).toBe("false");
    }
  });

  it("hides Unassigned when canAssignAnalyst is false and omits All samples when onClear is absent", () => {
    render(
      <ThemeProvider theme={getTheme("light")}>
        <SampleStatusKpiCards
          counts={COUNTS}
          activeKey="readyToRead"
          onSelect={vi.fn()}
          canAssignAnalyst={false}
        />
      </ThemeProvider>
    );

    const nav = screen.getByRole("navigation");
    const buttons = within(nav).getAllByRole("button");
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

  it("shows blank rather than 0 when counts or allCount are null", () => {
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
    expect(screen.queryByText("0", { selector: "p, span:not([aria-hidden])" })).toBeNull();
  });

  it("calls onSelect with the queue key and onClear for All samples, and keeps All pressed on deep-link keys", async () => {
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

    await user.click(buttons[3]);
    expect(onSelect).toHaveBeenCalledWith("awaitingReview");

    await user.click(buttons[6]);
    expect(onSelect).toHaveBeenCalledWith("unassigned");
  });
});
