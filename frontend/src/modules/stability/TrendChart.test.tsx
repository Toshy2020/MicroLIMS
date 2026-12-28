import { afterEach, expect, it, vi } from "vitest";
import type { PropsWithChildren } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TrendChart } from "./TrendChart";
import type { ResultGrid } from "../../services/stabilityService";
import { renderStability } from "./testFixtures";

type DotFn = (props: { cx?: number; cy?: number; value?: unknown; index?: number; payload?: { months: number; value: number | null; resultStatus?: string | null } }) => React.ReactElement;
type LineProps = { name: string; data: { months: number; value: number; resultStatus?: string | null }[]; type?: string; connectNulls?: boolean; dot?: DotFn };
type BoundProps = { y: number; label: { value: string } };
const { line, bound } = vi.hoisted(() => ({ line: vi.fn<(props: LineProps) => void>(), bound: vi.fn<(props: BoundProps) => void>() }));
// Recharts measures a browser layout. Keep the application chart components real and assert
// the lines and reference bounds passed to the third-party renderer.
vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: PropsWithChildren) => children,
  LineChart: ({ children }: PropsWithChildren) => children,
  CartesianGrid: () => null, Legend: () => null, Tooltip: () => null, XAxis: () => null, YAxis: () => null,
  Line: (props: LineProps) => { line(props); return null; },
  ReferenceLine: (props: BoundProps) => { bound(props); return null; }
}));
afterEach(() => { line.mockClear(); bound.mockClear(); localStorage.clear(); });

it("passes separate batch lines and the server limits for each limit set", () => {
  renderStability(<TrendChart trend={{
    points: [
      { batch: "L1", condition: "25/60", months: 0, limitSetId: 4, parameter: "Assay", unit: "%", value: 100 },
      { batch: "L2", condition: "25/60", months: 0, limitSetId: 4, parameter: "Assay", unit: "%", value: 99 },
      { batch: "L1", condition: "25/60", months: 6, limitSetId: 5, parameter: "Assay", unit: "%", value: 98 }
    ],
    limits: [
      { limitSetId: 4, sequence: 1, parameter: "Assay", unit: "%", lower: 95, upper: 105, limitType: "Range", limitText: "95–105" },
      { limitSetId: 5, sequence: 2, parameter: "Assay", unit: "%", lower: 96, upper: 105, limitType: "Range", limitText: "96–105" }
    ]
  }} />);
  expect(line.mock.calls.map(([props]) => [props.name, props.data])).toEqual([
    ["L1", [{ months: 0, value: 100 }]], ["L2", [{ months: 0, value: 99 }]], ["L1", [{ months: 6, value: 98 }]]
  ]);
  expect(bound.mock.calls.map(([props]) => [props.label.value, props.y])).toEqual([
    ["Lower limit 95", 95], ["Upper limit 105", 105], ["Lower limit 96", 96], ["Upper limit 105", 105]
  ]);
  expect(screen.getByText("25/60 · Assay · limit set 1")).toBeTruthy();
  expect(screen.getByText("25/60 · Assay · limit set 2")).toBeTruthy();
  expect(screen.queryByText(/limit set 4/u)).toBeNull();
  expect(screen.queryByText(/limit set 5/u)).toBeNull();
});

it("matches limits when unit/parameter are empty or null on bare numeric results and shows set sequence", () => {
  renderStability(<TrendChart
    limitSets={[{ id: 99, sequence: 3, createdByAmendmentId: 1, effectiveFromUtc: "2036-09-01T00:00:00Z" }]}
    trend={{
      points: [
        { batch: "L1", condition: "25/60", months: 3, limitSetId: 99, parameter: null, unit: null, value: 10 }
      ],
      limits: [
        { limitSetId: 99, sequence: 3, parameter: "", unit: "", lower: null, upper: 20, limitType: "NotMoreThan", limitText: "NMT 20" }
      ]
    }} />);
  expect(line.mock.calls.map(([props]) => [props.name, props.data])).toEqual([
    ["L1", [{ months: 3, value: 10 }]]
  ]);
  expect(bound.mock.calls.map(([props]) => [props.label.value, props.y])).toEqual([
    ["Upper limit 20", 20]
  ]);
  expect(screen.getByText("25/60 · Test · limit set 3")).toBeTruthy();
  expect(screen.queryByText(/limit set 99/u)).toBeNull();
});

it("renders the empty state when there are no numeric points", () => {
  renderStability(<TrendChart trend={{ points: [], limits: [] }} />);
  expect(screen.getByText("No numeric reported results for this test.")).toBeTruthy();
});

const point = (months: number, value: number) =>
  ({ batch: "L1", condition: "25/60", months, limitSetId: 4, parameter: "Assay", unit: "%", value });
// Months 0, 3 and 6 are time points of the condition; the test is scheduled only at the given ones.
function plan(scheduledIds: number[]): ResultGrid {
  return { batch: "L1", batchId: 1, condition: "25/60", studyConditionId: 2,
    columns: [0, 3, 6].map((months, i) => ({ timePointId: i + 1, months, pullId: null, pullStatus: null })),
    rows: [{ testCode: "ASSAY", testName: "Assay", cells: scheduledIds.map(timePointId => ({
      timePointId, pullId: null, pullStatus: null, sampleId: null, limitSetId: null, resultStatus: null, oosId: null, oosNumber: null,
      oosConclusion: null, oosUnderInvestigation: false, reportableRetestSignature: null, values: []
    })) }] };
}

it("leaves a gap, not a joined line, at a time point where the test is scheduled but has no value", () => {
  renderStability(<TrendChart test="ASSAY" trend={{ points: [point(0, 100), point(6, 98)], limits: [] }} grids={[plan([1, 2, 3])]} />);
  expect(line.mock.calls[0][0]).toMatchObject({
    data: [{ months: 0, value: 100 }, { months: 3, value: null }, { months: 6, value: 98 }], connectNulls: false, type: "linear"
  });
});

it("does not stretch the axis to time points before the first or after the last value", () => {
  renderStability(<TrendChart test="ASSAY" trend={{ points: [point(3, 99)], limits: [] }} grids={[plan([1, 2, 3])]} />);
  expect(line.mock.calls[0][0].data).toEqual([{ months: 3, value: 99 }]);
});

it("shows no gap at a time point where the test is not scheduled", () => {
  renderStability(<TrendChart test="ASSAY" trend={{ points: [point(0, 100), point(6, 98)], limits: [] }} grids={[plan([1, 3])]} />);
  expect(line.mock.calls[0][0].data).toEqual([{ months: 0, value: 100 }, { months: 6, value: 98 }]);
});

it("adds an OOS ring, legend entry, summary count, and table status only when OutOfSpecification occurs", async () => {
  const user = userEvent.setup();
  renderStability(<TrendChart trend={{
    points: [
      { batch: "L1", condition: "25/60", months: 0, limitSetId: 4, parameter: "Assay", unit: "%", value: 100, resultStatus: "WithinLimits" },
      { batch: "L1", condition: "25/60", months: 3, limitSetId: 4, parameter: "Assay", unit: "%", value: 90, resultStatus: "OutOfSpecification" }
    ],
    limits: []
  }} />);

  expect(screen.getByText(/1 point out of specification\./)).toBeTruthy();
  expect(screen.getByText("Out of specification")).toBeTruthy();

  const dotRenderer = line.mock.calls[0][0].dot!;
  const inLimitDot = render(<svg>{dotRenderer({ cx: 20, cy: 20, value: 100, index: 0, payload: { months: 0, value: 100, resultStatus: "WithinLimits" } })}</svg>);
  expect(inLimitDot.container.querySelector('[data-marker="oos-ring"]')).toBeNull();
  inLimitDot.unmount();

  const oosDot = render(<svg>{dotRenderer({ cx: 40, cy: 40, value: 90, index: 1, payload: { months: 3, value: 90, resultStatus: "OutOfSpecification" } })}</svg>);
  expect(oosDot.container.querySelector('[data-marker="oos-ring"]')).toBeTruthy();
  oosDot.unmount();

  await user.click(screen.getByRole("button", { name: /show table/i }));
  expect(screen.getByRole("columnheader", { name: "Status" })).toBeTruthy();
  expect(screen.getByRole("cell", { name: "Within Limits" })).toBeTruthy();
  expect(screen.getByRole("cell", { name: "Out of Specification" })).toBeTruthy();
});

it("does not show an OOS legend entry or summary count when no point is OutOfSpecification", () => {
  renderStability(<TrendChart trend={{
    points: [
      { batch: "L1", condition: "25/60", months: 0, limitSetId: 4, parameter: "Assay", unit: "%", value: 100, resultStatus: "WithinLimits" },
      { batch: "L1", condition: "25/60", months: 3, limitSetId: 4, parameter: "Assay", unit: "%", value: 98, resultStatus: null }
    ],
    limits: []
  }} />);
  expect(screen.queryByText("Out of specification")).toBeNull();
  expect(screen.queryByText(/out of specification/i)).toBeNull();
});
