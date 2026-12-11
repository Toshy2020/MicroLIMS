import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { appRoutes } from "./appRoutes";

function Crash(): never {
  throw new Error("provider tree crash");
}

afterEach(cleanup);

it("shows the app's own fallback, not the router default page, when the tree crashes under a data router", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const router = createMemoryRouter(appRoutes(<Crash />), { initialEntries: ["/anything"] });
  render(<RouterProvider router={router} />);
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toMatch(/something went wrong/i);
  expect(screen.queryByText(/Unexpected Application Error/i)).toBeNull();
  expect(screen.queryByText(/provider tree crash/)).toBeNull();
});
