import { afterEach, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { statusTone, statusTonesByMode } from "../../theme/statusTokens";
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
  ["Active", "info", "Active"],
  ["Cancelled", "detected", "Cancelled"],
  ["Discontinued", "detected", "Discontinued"]
] as const)("maps %s to the %s status tone and renders text", (status, expectedTone, expectedLabel) => {
  expect(statusTone(status === "Active" ? "StabilityActive" : status)).toBe(expectedTone);
  renderStability(<Status value={status} />);
  const chip = screen.getByText(expectedLabel).closest(".MuiChip-root");
  expect(chip).not.toBeNull();
  expect(getComputedStyle(chip as HTMLElement).color).not.toBe("");
  expect(statusTonesByMode.light[expectedTone].text).toBeTruthy();
});
