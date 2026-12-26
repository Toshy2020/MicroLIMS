import { cleanup, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { TrendPlot, type TrendSeries } from "./TrendPlot";

const CHART_WIDTH = 800;
const CHART_HEIGHT = 320;
const isChartWrapper = (el: Element) =>
  el.classList.contains("recharts-wrapper") || el.classList.contains("recharts-responsive-container");
const originals = {
  offsetWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth"),
  offsetHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight"),
  clientWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth"),
  clientHeight: Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight"),
  rect: HTMLElement.prototype.getBoundingClientRect,
  ResizeObserver: globalThis.ResizeObserver
};

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get(this: HTMLElement) { return isChartWrapper(this) ? CHART_WIDTH : 0; }
  });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get(this: HTMLElement) { return isChartWrapper(this) ? CHART_HEIGHT : 0; }
  });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get(this: HTMLElement) { return isChartWrapper(this) ? CHART_WIDTH : 0; }
  });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get(this: HTMLElement) { return isChartWrapper(this) ? CHART_HEIGHT : 0; }
  });
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    return isChartWrapper(this)
      ? ({ x: 0, y: 0, left: 0, top: 0, right: CHART_WIDTH, bottom: CHART_HEIGHT, width: CHART_WIDTH, height: CHART_HEIGHT, toJSON: () => ({}) } as DOMRect)
      : originals.rect.call(this);
  };
  globalThis.ResizeObserver = class {
    constructor(private cb: ResizeObserverCallback) {}
    observe(target: Element) {
      this.cb([{ target, contentRect: { width: CHART_WIDTH, height: CHART_HEIGHT } as DOMRectReadOnly } as ResizeObserverEntry], this as unknown as ResizeObserver);
    }
    unobserve() {}
    disconnect() {}
  };
});

afterAll(() => {
  if (originals.offsetWidth) Object.defineProperty(HTMLElement.prototype, "offsetWidth", originals.offsetWidth);
  if (originals.offsetHeight) Object.defineProperty(HTMLElement.prototype, "offsetHeight", originals.offsetHeight);
  if (originals.clientWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", originals.clientWidth);
  if (originals.clientHeight) Object.defineProperty(HTMLElement.prototype, "clientHeight", originals.clientHeight);
  HTMLElement.prototype.getBoundingClientRect = originals.rect;
  globalThis.ResizeObserver = originals.ResizeObserver;
});

afterEach(cleanup);

describe("TrendPlot tooltip", () => {
  it("lists every batch at the hovered month with its value, unit, and status word including OOS in the second batch", async () => {
    const user = userEvent.setup();
    const series: TrendSeries[] = [
      {
        label: "Batch-A",
        points: [
          { months: 0, value: 100, resultStatus: "WithinLimits" },
          { months: 3, value: 98, resultStatus: "WithinLimits" },
          { months: 6, value: 97, resultStatus: "WithinLimits" }
        ]
      },
      {
        label: "Batch-B",
        points: [
          { months: 0, value: 99, resultStatus: "WithinLimits" },
          { months: 3, value: 85, resultStatus: "OutOfSpecification" },
          { months: 6, value: 96, resultStatus: "WithinLimits" }
        ]
      }
    ];

    const { container } = render(
      <PinnedLightTheme>
        <TrendPlot series={series} boundaries={[]} monthLabel="Months" unit="%" />
      </PinnedLightTheme>
    );

    await waitFor(() => expect(container.querySelectorAll(".recharts-line-dots")).toHaveLength(2));
    const firstBatchDots = container.querySelectorAll(".recharts-line-dots")[0];
    const month3Dot = firstBatchDots.children[1].querySelector("circle")!;
    const cx = Number(month3Dot.getAttribute("cx"));
    const cy = Number(month3Dot.getAttribute("cy"));

    await user.pointer({
      target: container.querySelector(".recharts-wrapper")!,
      coords: { clientX: cx, clientY: cy }
    });

    await waitFor(() => {
      const text = container.querySelector(".recharts-tooltip-wrapper")?.textContent ?? "";
      expect(text).toContain("Months 3");
      expect(text).toContain("Batch-A");
      expect(text).toContain("98 %");
      expect(text).toContain("Within Limits");
      expect(text).toContain("Batch-B");
      expect(text).toContain("85 %");
      expect(text).toContain("Out of Specification");
    });
  });
});
