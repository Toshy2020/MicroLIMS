import { StrictMode, useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { PinnedLightTheme } from "../../theme/PinnedLightTheme";
import { FieldHint } from "../../components/FieldHint";
import { useRouteFocus } from "../../layouts/useRouteFocus";
import { HelpPage } from "./HelpPage";
import { HelpPanelProvider, useHelpPanel } from "./HelpPanelContext";
import type { HelpPanelServices, HelpSearchResult } from "./HelpPanelContext";
import { HelpPanelSlot } from "./HelpPanelSlot";
import { MarkdownView } from "./MarkdownView";
import { loadChapterText } from "./content/guideLoader";
import { WhatsNewDialog } from "./whatsNew/WhatsNewDialog";

// Chapters, search and the panel are the real ones unless a test needs a failure.
const WAIT = { timeout: 5000 };
const RECEIVING = "12-sample-receiving";
let scrolled: Element[] = [];

beforeEach(() => {
  scrolled = [];
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
    scrolled.push(this);
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// The parts of MainLayout that matter here: the page is rebuilt on every path change
// and route focus moves to the new page's h1.
function Layout({ services, loadPanel }: { services?: HelpPanelServices; loadPanel?: () => Promise<never> }) {
  const location = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  useRouteFocus(mainRef, location.pathname);
  return (
    <div>
      <nav aria-label="Side">
        <a href="#side">Side link</a>
      </nav>
      <main ref={mainRef} tabIndex={-1}>
        <div key={location.pathname}>
          <Outlet />
        </div>
      </main>
      <HelpPanelSlot services={services} loadPanel={loadPanel} />
    </div>
  );
}

function Opener() {
  const { openPanel, helpButtonRef } = useHelpPanel();
  return (
    <button type="button" ref={helpButtonRef} onClick={() => openPanel()}>
      Open help
    </button>
  );
}

interface AppOptions {
  path?: string;
  services?: HelpPanelServices;
  search?: (query: string) => Promise<HelpSearchResult[]>;
  loadPanel?: () => Promise<never>;
}

function renderApp({ path = "/receiving", services, search, loadPanel }: AppOptions = {}) {
  return render(
    <StrictMode>
      <PinnedLightTheme>
        <MemoryRouter initialEntries={[path]}>
          <HelpPanelProvider>
            <Opener />
            <Routes>
              <Route element={<Layout services={services} loadPanel={loadPanel} />}>
                <Route
                  path="/receiving"
                  element={
                    <>
                      <h1>Receiving</h1>
                      <FieldHint id="code" label="Item Code" hint={{ text: "A hint.", guide: { chapterId: "17-review" } }} />
                    </>
                  }
                />
                <Route path="/help" element={<HelpPage search={search} />} />
                <Route path="/help/:chapterId" element={<HelpPage search={search} />} />
              </Route>
            </Routes>
          </HelpPanelProvider>
        </MemoryRouter>
      </PinnedLightTheme>
    </StrictMode>
  );
}

async function openPanel(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Open help" }));
  return screen.findByRole("region", { name: "Help" }, WAIT);
}

const headingNamed = (scope: HTMLElement, name: string | RegExp) =>
  within(scope).findByRole("heading", { name }, WAIT);

describe("chapter links inside a chapter", () => {
  it.each(["Control", "Meta", "Shift"])("%s+click is left to the browser (new tab or window)", async (key) => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    render(<MarkdownView markdown="[OOS](20-oos-tracking.md)" onNavigate={onNavigate} />);
    let prevented: boolean | null = null;
    const record = (event: MouseEvent) => {
      prevented = event.defaultPrevented;
      event.preventDefault();
    };
    document.addEventListener("click", record);
    await user.keyboard(`{${key}>}`);
    await user.click(screen.getByRole("link", { name: "OOS" }));
    await user.keyboard(`{/${key}}`);
    document.removeEventListener("click", record);
    expect(prevented).toBe(false);
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("a middle click is not intercepted", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    render(<MarkdownView markdown="[OOS](20-oos-tracking.md)" onNavigate={onNavigate} />);
    await user.pointer({ keys: "[MouseMiddle]", target: screen.getByRole("link", { name: "OOS" }) });
    expect(onNavigate).not.toHaveBeenCalled();
  });
});

describe("help page", () => {
  it("does not take focus when a chapter is the first thing loaded", async () => {
    renderApp({ path: `/help/${RECEIVING}` });
    await screen.findByRole("heading", { level: 2, name: "12. Sample Receiving" }, WAIT);
    expect(document.activeElement).toBe(document.body);
  });

  it("choosing a chapter from the list puts focus on the chapter heading; previous and next do the same", async () => {
    const user = userEvent.setup();
    renderApp({ path: "/help" });
    await user.click(screen.getByRole("link", { name: /Sample Receiving/ }));
    const title = await screen.findByRole("heading", { level: 2, name: "12. Sample Receiving" }, WAIT);
    await waitFor(() => expect(document.activeElement).toBe(title), WAIT);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);

    const pager = screen.getByRole("navigation", { name: "Chapter navigation" });
    expect(within(pager).getByRole("link", { name: /Previous.*11\. Sample Management/ })).toBeTruthy();
    await user.click(within(pager).getByRole("link", { name: /Next.*13\. Test Orders/ }));
    const next = await screen.findByRole("heading", { level: 2, name: /^13\. Test Orders/ }, WAIT);
    await waitFor(() => expect(document.activeElement).toBe(next), WAIT);
  });

  it("the first and last chapters have only one neighbour", async () => {
    renderApp({ path: "/help/01-introduction" });
    const pager = await screen.findByRole("navigation", { name: "Chapter navigation" }, WAIT);
    expect(within(pager).queryByRole("link", { name: /Previous/ })).toBeNull();
    expect(within(pager).getByRole("link", { name: /Next/ })).toBeTruthy();
  });

  it("searches the real guide, opens a result at its heading and focuses it", async () => {
    const user = userEvent.setup();
    renderApp({ path: "/help" });
    await user.type(screen.getByRole("searchbox", { name: "Search the guide" }), "Receiving Environmental Monitoring Samples");
    const results = await screen.findByRole("list", { name: "Search results" }, WAIT);
    expect(screen.queryByRole("list", { name: "Guide chapters" })).toBeNull();
    await user.click(within(results).getAllByRole("button", { name: /Sample Receiving: 12\.2/ })[0]);
    const section = await screen.findByRole("heading", { level: 3, name: /12\.2 Receiving Environmental/ }, WAIT);
    await waitFor(() => expect(document.activeElement).toBe(section), WAIT);
    expect(scrolled).toContain(section);
    expect((screen.getByRole("searchbox", { name: "Search the guide" }) as HTMLInputElement).value).toBe("");
  });

  it("a result in the chapter already open shows its heading", async () => {
    const user = userEvent.setup();
    renderApp({ path: `/help/${RECEIVING}` });
    await screen.findByRole("heading", { level: 2, name: "12. Sample Receiving" }, WAIT);
    await user.type(screen.getByRole("searchbox", { name: "Search the guide" }), "Receiving Environmental Monitoring Samples");
    const results = await screen.findByRole("list", { name: "Search results" }, WAIT);
    await user.click(within(results).getAllByRole("button", { name: /Sample Receiving: 12\.2/ })[0]);
    const section = await screen.findByRole("heading", { level: 3, name: /12\.2 Receiving Environmental/ }, WAIT);
    await waitFor(() => expect(document.activeElement).toBe(section), WAIT);
    expect(scrolled).toContain(section);
  });

  it("a failed search offers Retry, and clearing it returns to the chapter", async () => {
    const user = userEvent.setup();
    let calls = 0;
    const search = vi.fn(async () => {
      calls += 1;
      if (calls < 3) throw new Error("chunk failed");
      return [{ chapterId: "17-review", title: "Review", heading: "Review", excerpt: "found it" }];
    });
    renderApp({ path: `/help/${RECEIVING}`, search });
    const title = await screen.findByRole("heading", { level: 2, name: "12. Sample Receiving" }, WAIT);
    const box = screen.getByRole("searchbox", { name: "Search the guide" });
    await user.type(box, "review");
    await user.click(await screen.findByRole("button", { name: "Retry" }, WAIT));
    expect(document.activeElement).toBe(box);
    await screen.findByRole("button", { name: "Retry" }, WAIT);
    await user.clear(box);
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "12. Sample Receiving" })).toBe(title);
  });
});

// The real chapter, after a failed download (StrictMode asks twice, so two calls fail there).
function failingFirst(failures: number) {
  let calls = 0;
  return async (id: string) => {
    calls += 1;
    if (calls <= failures) throw new Error("chunk failed");
    return loadChapterText(id);
  };
}

describe("retry of a failed chapter", () => {
  it("on the page, puts focus on the chapter heading", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={[`/help/${RECEIVING}`]}>
        <Routes>
          <Route path="/help/:chapterId" element={<HelpPage loadChapter={failingFirst(1)} />} />
        </Routes>
      </MemoryRouter>
    );
    await user.click(await screen.findByRole("button", { name: "Retry" }));
    const title = await screen.findByRole("heading", { level: 2, name: "12. Sample Receiving" }, WAIT);
    await waitFor(() => expect(document.activeElement).toBe(title), WAIT);
  });

  it("in the panel, puts focus on the chapter heading", async () => {
    const user = userEvent.setup();
    renderApp({ services: { loadChapter: failingFirst(2) } });
    const panel = await openPanel(user);
    await user.click(await within(panel).findByRole("button", { name: "Retry" }, WAIT));
    const title = await headingNamed(panel, "12. Sample Receiving");
    await waitFor(() => expect(document.activeElement).toBe(title), WAIT);
  });
});

describe("What's new", () => {
  it("shows the release date as the same calendar day", async () => {
    render(
      <WhatsNewDialog
        open
        onClose={() => {}}
        role="Analyst"
        notes={[{ version: "9.0.0", date: "2026-11-14", items: [{ roles: "all", text: "An item." }] }]}
      />
    );
    expect(await screen.findByText("14 Nov 2026")).toBeTruthy();
  });
});

describe("help panel", () => {
  it("searches the real guide and moves focus to the chosen heading", async () => {
    const user = userEvent.setup();
    renderApp();
    const panel = await openPanel(user);
    await user.type(within(panel).getByRole("searchbox", { name: "Search the guide" }), "Receiving Environmental Monitoring Samples");
    const results = await within(panel).findByRole("list", { name: "Search results" }, WAIT);
    await user.click(within(results).getAllByRole("button", { name: /Sample Receiving: 12\.2/ })[0]);
    const section = await headingNamed(panel, /12\.2 Receiving Environmental/);
    await waitFor(() => expect(document.activeElement).toBe(section), WAIT);
  });

  it("a result in the chapter already shown scrolls to its heading", async () => {
    const user = userEvent.setup();
    renderApp({ services: { resolveTarget: () => ({ chapterId: RECEIVING }) } });
    const panel = await openPanel(user);
    await headingNamed(panel, "12. Sample Receiving");
    await user.type(within(panel).getByRole("searchbox", { name: "Search the guide" }), "Receiving Environmental Monitoring Samples");
    const results = await within(panel).findByRole("list", { name: "Search results" }, WAIT);
    scrolled = [];
    await user.click(within(results).getAllByRole("button", { name: /Sample Receiving: 12\.2/ })[0]);
    const section = await headingNamed(panel, /12\.2 Receiving Environmental/);
    await waitFor(() => expect(scrolled).toContain(section), WAIT);
  });

  it("a chapter link moves focus to the new chapter's heading", async () => {
    const user = userEvent.setup();
    renderApp({ services: { resolveTarget: () => ({ chapterId: "02-purpose-scope" }) } });
    const panel = await openPanel(user);
    await user.click(await within(panel).findByRole("link", { name: "chapter 4" }, WAIT));
    const title = await headingNamed(panel, /^4\. User Roles/);
    await waitFor(() => expect(document.activeElement).toBe(title), WAIT);
  });

  it("a field hint's Read more is not hidden by the search results", async () => {
    const user = userEvent.setup();
    renderApp();
    const panel = await openPanel(user);
    await user.type(within(panel).getByRole("searchbox", { name: "Search the guide" }), "receiving");
    await within(panel).findByRole("list", { name: "Search results" }, WAIT);
    await user.click(screen.getByRole("button", { name: /Item Code/ }));
    await user.click(await screen.findByRole("button", { name: "Read more" }));
    expect(await headingNamed(panel, "17. Review")).toBeTruthy();
    expect(within(panel).queryByRole("list", { name: "Search results" })).toBeNull();
    expect(panel.contains(document.activeElement)).toBe(true);
  });

  it("Open the full guide keeps the heading the panel was showing", async () => {
    const user = userEvent.setup();
    renderApp({ services: { resolveTarget: (path) => ({ chapterId: RECEIVING, heading: path === "/receiving" ? "12.2 Receiving Environmental Monitoring Samples" : undefined }) } });
    const panel = await openPanel(user);
    await headingNamed(panel, /12\.2 Receiving Environmental/);
    await user.click(within(panel).getByRole("link", { name: "Open the full guide" }));
    const main = screen.getByRole("main");
    const section = await headingNamed(main, /12\.2 Receiving Environmental/);
    await waitFor(() => expect(scrolled).toContain(section), WAIT);
  });

  it("a failed download of the panel is contained, and Retry loads it", async () => {
    const user = userEvent.setup();
    let calls = 0;
    const loadPanel = vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw new Error("chunk failed");
      return import("./HelpPanel").then((m) => ({ default: m.HelpPanel }));
    }) as unknown as () => Promise<never>;
    vi.spyOn(console, "error").mockImplementation(() => {});
    renderApp({ loadPanel });
    await user.click(screen.getByRole("button", { name: "Open help" }));
    const panel = await screen.findByRole("region", { name: "Help" }, WAIT);
    expect(within(panel).getByRole("alert").textContent).toContain("Help could not be loaded.");
    expect(screen.getByRole("heading", { name: "Receiving" })).toBeTruthy();
    await user.click(within(panel).getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("searchbox", { name: "Search the guide" }, WAIT)).toBeTruthy();
    expect(screen.queryByText("Help could not be loaded.")).toBeNull();
  });

  it("shows that it is loading while the panel downloads, and can be closed", async () => {
    const user = userEvent.setup();
    const loadPanel = () => new Promise<never>(() => {});
    renderApp({ loadPanel });
    await user.click(screen.getByRole("button", { name: "Open help" }));
    expect(screen.getByRole("status", { name: "Loading help" })).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("status", { name: "Loading help" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open help" }));
  });

  it("on a phone what is behind the panel is inert until it closes", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("max-width"),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false
    }));
    const user = userEvent.setup();
    renderApp();
    await openPanel(user);
    const main = screen.getByRole("main", { hidden: true });
    const side = screen.getByRole("navigation", { name: "Side", hidden: true });
    expect(main.hasAttribute("inert")).toBe(true);
    expect(side.hasAttribute("inert")).toBe(true);
    await user.click(screen.getByRole("button", { name: "Close help" }));
    expect(main.hasAttribute("inert")).toBe(false);
    expect(side.hasAttribute("inert")).toBe(false);
  });

  it("on a wide screen the page behind stays usable", async () => {
    const user = userEvent.setup();
    renderApp();
    await openPanel(user);
    expect(screen.getByRole("main").hasAttribute("inert")).toBe(false);
  });
});

describe("chapter presentation", () => {
  it("a table that overflows can be scrolled by keyboard and has a name", async () => {
    const widths = (name: "scrollWidth" | "clientWidth", value: number) =>
      vi.spyOn(HTMLElement.prototype, name, "get").mockReturnValue(value);
    const scroll = widths("scrollWidth", 900);
    const client = widths("clientWidth", 300);
    render(<MarkdownView markdown={"| Role | Can approve |\n|---|---|\n| QA | Yes |"} onNavigate={() => {}} />);
    const region = await screen.findByRole("region", { name: "Table: Role, Can approve" });
    expect(region.tabIndex).toBe(0);
    scroll.mockRestore();
    client.mockRestore();
  });

  it("a table that fits is not a tab stop", () => {
    render(<MarkdownView markdown={"| Role |\n|---|\n| QA |"} onNavigate={() => {}} />);
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("a link to another site says that it opens in a new tab", () => {
    render(<MarkdownView markdown="[site](https://example.com/x)" onNavigate={() => {}} />);
    expect(screen.getByRole("link", { name: "site (opens in a new tab)" })).toBeTruthy();
  });
});

describe("reading the panel by keyboard", () => {
  it("makes the scrolling guide text a named tab stop", async () => {
    const user = userEvent.setup();
    renderApp();
    await openPanel(user);
    const text = screen.getByRole("group", { name: "User guide" });
    expect(text.tabIndex).toBe(0);
    expect(text.contains(await screen.findByRole("heading", { level: 2, name: /^\d+\. / }, WAIT))).toBe(true);
  });
});
