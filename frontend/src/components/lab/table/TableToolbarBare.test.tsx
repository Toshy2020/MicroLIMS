// Batch 5b: inside a filter bar the toolbar has no line of its own.
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { PinnedLightTheme } from "../../../theme/PinnedLightTheme";
import { TableToolbar } from "./TableToolbar";
import { useTableState } from "./useTableState";

function Bar({ bare }: { bare?: boolean }) {
  const tableState = useTableState("labConfig.cryovials");
  return <TableToolbar tableKey="labConfig.cryovials" tableState={tableState} showSearch={false} bare={bare} />;
}

const borderOf = (bare?: boolean) => {
  render(<PinnedLightTheme><MemoryRouter><Bar bare={bare} /></MemoryRouter></PinnedLightTheme>);
  return getComputedStyle(screen.getByRole("toolbar").parentElement!).borderBottomStyle;
};

afterEach(cleanup);

describe("TableToolbar", () => {
  it("P4: draws its line on its own and none inside a filter bar", () => {
    expect(borderOf()).toBe("solid");
    cleanup();
    expect(borderOf(true)).not.toBe("solid");
  });
});
