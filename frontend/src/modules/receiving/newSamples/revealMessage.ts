// A message about a save: focus it and bring it clear of the sticky header and the banners.
export function revealMessage(name: "summary" | "unknown"): void {
  const node = document.querySelector<HTMLElement>(`[data-save-message="${name}"]`);
  node?.focus({ preventScroll: true });
  node?.scrollIntoView?.({ block: "center" });
}
