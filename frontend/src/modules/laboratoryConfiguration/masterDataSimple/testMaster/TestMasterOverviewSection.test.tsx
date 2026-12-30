import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { PinnedLightTheme } from "../../../../theme/PinnedLightTheme";
import type { TestDefinitionOption } from "../../../../hooks/useTestDefinitions";
import { TestMasterOverviewSection } from "./TestMasterOverviewSection";

const test: TestDefinitionOption = {
  id: 71, code: "PH", displayName: "pH", isActive: true, workflowType: "Measurement",
  physchemArea: "FinishedProduct", cleaningGroup: "OtherTest", cleaningTechnique: "Other"
};

afterEach(cleanup);

describe("Test Master record: group in after cleaning", () => {
  const renderOverview = (shown: TestDefinitionOption) =>
    render(
      <PinnedLightTheme>
        <TestMasterOverviewSection test={shown} labName="Physicochemical" isFp />
      </PinnedLightTheme>
    );

  it("shows the stored group", () => {
    renderOverview(test);
    expect(screen.getByText("Group in after cleaning").nextElementSibling?.textContent).toBe("Other test");
  });

  it("shows no group row for a test without one", () => {
    renderOverview({ ...test, cleaningGroup: null, cleaningTechnique: "HPLC" });
    expect(screen.queryByText("Group in after cleaning")).toBeNull();
  });
});
