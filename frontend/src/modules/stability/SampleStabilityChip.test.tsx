import { afterEach, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { SampleStabilityChip } from "./SampleStabilityChip";
import { renderStability } from "./testFixtures";

afterEach(() => localStorage.clear());

it("shows the server's protocol, condition, month and batch on a linked sample", () => {
  renderStability(<SampleStabilityChip stability={{ protocolId: 42, protocolNumber: "STB-2036-042",
    conditionCode: "25/60", conditionLabel: "25 C / 60% RH", months: 6, batchNumber: "LOT-01", pullId: 7 }} />);
  expect(screen.getByText("Stability: STB-2036-042 / 25/60 / 6 M / LOT-01")).toBeTruthy();
});

it("leaves routine samples without a stability chip", () => {
  renderStability(<SampleStabilityChip stability={null} />);
  expect(screen.queryByText(/^Stability:/u)).toBeNull();
});
