// Values an address or a navigation state carries are checked here before they are used.

/** A positive whole number written in digits, else undefined. */
export function positiveInt(value: string | null | undefined): number | undefined {
  return value && /^[1-9]\d*$/u.test(value) ? Number(value) : undefined;
}

export function allowedPageSize(value: string | null): number {
  const size = positiveInt(value);
  return size !== undefined && [25, 50, 100].includes(size) ? size : 25;
}

/** The list the reader came from, only when it is that list's own address. */
export function backTo(list: string, state: unknown, fallback = list): string {
  const from = (state as { from?: unknown } | null)?.from;
  return typeof from === "string" && (from === list || from.startsWith(`${list}?`)) ? from : fallback;
}

/** The page's h1, made focusable for as long as it holds focus: where focus goes when the opener is gone. */
export function pageHeading(): HTMLElement | null {
  const heading = document.querySelector<HTMLElement>("h1");
  if (heading && !heading.hasAttribute("tabindex")) {
    heading.setAttribute("tabindex", "-1");
    heading.addEventListener("blur", () => heading.removeAttribute("tabindex"), { once: true });
  }
  return heading;
}
