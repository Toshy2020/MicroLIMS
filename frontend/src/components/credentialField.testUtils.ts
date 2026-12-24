import { AxiosError, AxiosHeaders, type AxiosResponse, type InternalAxiosRequestConfig } from "axios";
import type { UserEvent } from "@testing-library/user-event";
import { expect } from "vitest";
import { apiClient } from "../services/apiClient";

// Serves `"<method> <url>"` routes at the apiClient adapter boundary (no service module is replaced).
// An unrouted request is refused with a 404, as the real server would; returns the requests seen.
export function routeApi(routes: Record<string, unknown>) {
  const seen: string[] = [];
  apiClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const key = `${(config.method ?? "get").toLowerCase()} ${config.url}`;
    seen.push(key);
    const response = (status: number, data: unknown) =>
      ({ config, data, status, statusText: String(status), headers: new AxiosHeaders() }) as AxiosResponse;
    if (!(key in routes)) throw new AxiosError("Not routed", "ERR_BAD_REQUEST", config, undefined, response(404, { message: "Not routed" }));
    return response(200, routes[key]);
  };
  return seen;
}


// W5-1.4 DOM and clipboard checks for one credential input. They show what the browser is told
// (type, autocomplete, name/id, label) and that paste and copy are not cancelled. They cannot show
// password-manager autofill or backend identity verification: those need other evidence.
export interface CredentialExpectation {
  type: "password" | "text";
  autocomplete: string;
  // The accessible label text, exactly as rendered (the required asterisk is not part of it).
  label: string;
  // Authored `name` attribute, or null when the field has none.
  name: string | null;
  // Authored `id`, or null when MUI generates it (then only the label association is pinned).
  id: string | null;
  // Explicit aria-label on the input, or null when there is none.
  ariaLabel: string | null;
  required: boolean;
}

const PASTED = "p@ste 1x";

export async function pinCredentialField(user: UserEvent, input: HTMLInputElement, expected: CredentialExpectation) {
  expect(input.tagName).toBe("INPUT");
  expect(input.getAttribute("type")).toBe(expected.type);
  expect(input.getAttribute("autocomplete")).toBe(expected.autocomplete);
  expect(input.getAttribute("name")).toBe(expected.name);
  expect(input.getAttribute("aria-label")).toBe(expected.ariaLabel);
  expect(input.required).toBe(expected.required);
  if (expected.id === null) expect(input.id).not.toBe("");
  else expect(input.id).toBe(expected.id);
  // Label association: the generated or authored id is the label's `for`.
  const labels = Array.from(input.labels ?? []);
  expect(labels).toHaveLength(1);
  expect(labels[0].htmlFor).toBe(input.id);
  expect((labels[0].textContent ?? "").replace(/[\s*\u2009]+$/, "")).toBe(expected.label);
  // No inline handlers that could cancel paste or copy.
  expect(input.getAttribute("onpaste")).toBeNull();
  expect(input.getAttribute("oncopy")).toBeNull();

  const cancelled: Record<string, boolean[]> = { paste: [], copy: [] };
  const listener = (event: Event) => { cancelled[event.type].push(event.defaultPrevented); };
  document.addEventListener("paste", listener);
  document.addEventListener("copy", listener);
  try {
    expect(input.value).toBe("");
    await user.click(input);
    await user.paste(PASTED);
    expect(input.value).toBe(PASTED);
    expect(cancelled.paste).toEqual([false]);
    // Copy event cancellation is checked on its own: a handler that cancels it would show true here.
    input.select();
    await user.copy();
    expect(cancelled.copy).toEqual([false]);
    expect(input.value).toBe(PASTED);
  } finally {
    document.removeEventListener("paste", listener);
    document.removeEventListener("copy", listener);
  }
  await user.clear(input);
  expect(input.value).toBe("");
}
