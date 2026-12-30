import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { LabPage } from "./LabPage";

const show = (titlePrintHidden?: boolean) =>
  render(
    <MemoryRouter>
      <LabPage title="Cryovials" titlePrintHidden={titlePrintHidden} hideStar kpis={<div>tabs</div>}>
        <p>content</p>
      </LabPage>
    </MemoryRouter>
  );

// The page's direct children: the Stack's own gap is the only space between them.
const headerOf = () => {
  const page = screen.getByText("content").parentElement!;
  return { page, first: page.firstElementChild as HTMLElement };
};

describe("LabPage", () => {
  it("adds no wrapper with a second margin around the title of an ordinary page", () => {
    show();
    const { first } = headerOf();
    // The header itself (a flex row) is the direct child, not a box around it.
    expect(getComputedStyle(first).display).toBe("flex");
    expect(first.contains(screen.getByRole("heading", { level: 1, name: "Cryovials" }))).toBe(true);
    expect(first.classList.contains("no-print")).toBe(false);
  });

  it("leaves the title out of the print without adding space under it", () => {
    show(true);
    const { first } = headerOf();
    expect(first.classList.contains("no-print")).toBe(true);
    expect(first.contains(screen.getByRole("heading", { level: 1, name: "Cryovials" }))).toBe(true);
    expect(getComputedStyle(first.firstElementChild!).marginBottom).toBe("0px");
  });
});
