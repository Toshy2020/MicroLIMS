function normalise(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

// Scrolls the heading whose text matches into view; exact match first, then
// "contains". Returns the heading it scrolled to, or null.
export function scrollToHeading(container: HTMLElement, heading: string, smooth: boolean): HTMLElement | null {
  const wanted = normalise(heading);
  if (!wanted) return null;
  const headings = Array.from(container.querySelectorAll<HTMLElement>("h2, h3, h4, h5, h6"));
  const target =
    headings.find((h) => normalise(h.textContent ?? "") === wanted) ??
    headings.find((h) => normalise(h.textContent ?? "").includes(wanted));
  if (!target || typeof target.scrollIntoView !== "function") return null;
  target.scrollIntoView({ block: "start", behavior: smooth ? "smooth" : "auto" });
  return target;
}

// Moves focus to a heading of the guide text (headings are not tab stops).
export function focusHeading(heading: HTMLElement | null, options?: FocusOptions): void {
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus(options);
}
