import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { FilterBar } from "./FilterBar";

// A page that applies the search only when the test says so, as a busy page does
// (the table state lives in the address, so the value comes back a render later).
let received: string[] = [];
let applyToPage: (value: string) => void = () => undefined;

function SlowPage() {
  const [search, setSearch] = useState("");
  applyToPage = setSearch;
  return (
    <PinnedLightTheme>
      <FilterBar search={search} onSearch={(value) => { received.push(value); }} placeholder="Search records" />
    </PinnedLightTheme>
  );
}

const box = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Search records" });
const sent = (value: string) => waitFor(() => expect(received[received.length - 1]).toBe(value));

afterEach(() => {
  cleanup();
  received = [];
});

describe("FilterBar search text", () => {
  it("keeps letters typed while the page is still applying the previous search", async () => {
    const user = userEvent.setup();
    render(<SlowPage />);
    await user.type(box(), "sn-");
    await sent("sn-");
    await user.type(box(), "300");
    act(() => applyToPage("sn-"));
    expect(box().value).toBe("sn-300");
    await sent("sn-300");
  });

  it("ignores an older search that comes back after a newer one was sent", async () => {
    const user = userEvent.setup();
    render(<SlowPage />);
    await user.type(box(), "a");
    await sent("a");
    await user.type(box(), "b");
    await sent("ab");
    act(() => applyToPage("a"));
    act(() => applyToPage("ab"));
    expect(box().value).toBe("ab");
  });

  it("still follows a change made by the page, such as Reset or a saved view", async () => {
    const user = userEvent.setup();
    render(<SlowPage />);
    await user.type(box(), "balance");
    await sent("balance");
    act(() => applyToPage("balance"));
    act(() => applyToPage(""));
    expect(box().value).toBe("");
    act(() => applyToPage("incubator"));
    expect(box().value).toBe("incubator");
  });
});
