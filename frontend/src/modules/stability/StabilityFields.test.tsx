import { afterEach, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { statusShape, statusTone } from "../../theme/statusTokens";
import { Status } from "./StabilityFields";
import { renderStability } from "./testFixtures";

afterEach(() => localStorage.clear());

it.each([
  ["OutOfSpecification", "detected", "Out of specification"],
  ["WithinLimits", "notDetected", "Within limits"],
  ["ActionLimitExceeded", "action", "Action limit exceeded"],
  ["Missed", "action", "Missed"],
  ["OosUnderInvestigation", "action", "OOS under investigation"],
  ["RetestPending", "pending", "Retest pending"],
  ["Scheduled", "pending", "Scheduled"],
  ["Draft", "pending", "Draft"],
  ["Active", "notDetected", "Active"],
  ["Cancelled", "detected", "Cancelled"],
  ["Discontinued", "detected", "Discontinued"]
] as const)("maps %s to the %s status tone and renders StatusBadge with icon", (status, expectedTone, expectedLabel) => {
  expect(statusTone(status)).toBe(expectedTone);
  renderStability(<Status value={status} />);
  const label = screen.getByText(expectedLabel);
  expect(label.closest(".MuiChip-root")).toBeNull();
  const badge = label.closest("[data-status-tone]");
  expect(badge?.getAttribute("data-status-tone")).toBe(expectedTone);
  expect(badge?.querySelector("[data-status-shape]")?.getAttribute("data-status-shape")).toBe(statusShape(status));
});
