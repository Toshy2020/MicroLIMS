import type { KeyboardEvent } from "react";

// Publishing and saving are done with their button, as before: Enter in the title field or on a
// checkbox must not send a half written post.
export function noImplicitSubmit(e: KeyboardEvent<HTMLElement>) {
  if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") e.preventDefault();
}
