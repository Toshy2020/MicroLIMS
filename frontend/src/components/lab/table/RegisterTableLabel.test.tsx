import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { RegisterTable } from "../RegisterTable";

afterEach(cleanup);

const columns = [{ key: "name", label: "Name" }];

describe("RegisterTable accessible name", () => {
  it("names the table when a label is given and leaves it unnamed otherwise", () => {
    const { rerender } = render(
      <PinnedLightTheme>
        <RegisterTable label="Accounts" columns={columns} rows={[{ name: "a" }]} getRowId={(r) => r.name} empty={{ title: "none" }} />
      </PinnedLightTheme>
    );
    expect(screen.getByRole("table", { name: "Accounts" })).toBeTruthy();
    rerender(
      <PinnedLightTheme>
        <RegisterTable columns={columns} rows={[{ name: "a" }]} getRowId={(r) => r.name} empty={{ title: "none" }} />
      </PinnedLightTheme>
    );
    expect(screen.getByRole("table").hasAttribute("aria-label")).toBe(false);
  });
});
