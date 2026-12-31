import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { FirstResultLimitNotice } from "./FirstResultLimitNotice";

afterEach(cleanup);

describe("FirstResultLimitNotice", () => {
  it("shows the server's limit of the first result for each parameter", () => {
    render(
      <PinnedLightTheme>
        <FirstResultLimitNotice
          rows={[
            { parameterName: "pH", specification: "5 - 7", alertLimit: null, actionLimit: null },
            { parameterName: null, specification: "NMT 100", alertLimit: "50", actionLimit: "75" }
          ]}
        />
      </PinnedLightTheme>
    );

    const notice = screen.getByRole("alert");
    expect(notice.textContent).toContain("Limit of the first result");
    expect(notice.textContent).toContain("5 - 7");
    expect(notice.textContent).toContain("Alert 50");
    expect(notice.textContent).toContain("Action 75");
  });

  it("shows nothing on a first test", () => {
    render(
      <PinnedLightTheme>
        <FirstResultLimitNotice rows={null} />
      </PinnedLightTheme>
    );

    expect(screen.queryByRole("alert")).toBeNull();
  });
});
