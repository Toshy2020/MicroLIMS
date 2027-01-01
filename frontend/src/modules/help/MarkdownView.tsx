import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import Markdown from "react-markdown";
import type { Components } from "react-markdown";
// GitHub table syntax: 12 guide chapters use tables. remark-gfm only adds
// markdown syntax (tables, autolinks, strikethrough); raw HTML stays disabled.
import remarkGfm from "remark-gfm";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { visuallyHidden } from "@mui/utils";
import { useTranslation } from "../../i18n";
import { monospaceFontFamily } from "../../theme/palette";

export interface MarkdownViewProps {
  markdown: string;
  onNavigate(chapterId: string, heading?: string): void;
}

// Guide text is rendered with raw HTML disabled (react-markdown's default;
// rehype-raw is deliberately not installed) so markup or script in a chapter
// is shown as text and never becomes an element. No dangerouslySetInnerHTML.
const SCREENSHOT = /^(?:\.{1,2}\/)*[Ss]creenshots\/(.+)$/;
const CHAPTER_LINK = /^(?:\.\/)?(\d\d-[a-z0-9-]+)(?:\.md)?(?:#(.*))?$/i;

export function rewriteImageSrc(src: string): string {
  const match = SCREENSHOT.exec(src);
  return match ? `/help/screenshots/${match[1]}` : src;
}

const OTHER_SITE = /^(?:https?:)?\/\//i;

const REMARK_PLUGINS = [remarkGfm];

type HeadingTag = "h2" | "h3" | "h4" | "h5" | "h6";
type HeadingVariant = "h5" | "h6" | "subtitle1" | "subtitle2";

// The chapter title (## N. Title) becomes h2 and deeper levels follow, capped
// at h6. The panel supplies the h1 above, so nothing here is an h1.
function headingRenderer(tag: HeadingTag, variant: HeadingVariant) {
  return function GuideHeading({ children }: { children?: ReactNode } & ComponentPropsWithoutRef<"h2">) {
    return (
      <Typography component={tag} variant={variant} sx={{ mt: 2, mb: 1, fontWeight: 600, scrollMarginTop: 16 }}>
        {children}
      </Typography>
    );
  };
}

const HEADINGS = {
  h1: headingRenderer("h2", "h5"),
  h2: headingRenderer("h2", "h5"),
  h3: headingRenderer("h3", "h6"),
  h4: headingRenderer("h4", "subtitle1"),
  h5: headingRenderer("h5", "subtitle2"),
  h6: headingRenderer("h6", "subtitle2")
};

// A wide table or code block scrolls sideways in its own box. Only while it
// overflows is the box a named tab stop, so the keyboard can scroll it.
function ScrollRegion({ kind, children }: { kind: "table" | "code"; children: ReactNode }) {
  const { t } = useTranslation("help");
  const ref = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  const [columns, setColumns] = useState("");

  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const measure = () => {
      setOverflows(box.scrollWidth > box.clientWidth);
      setColumns(Array.from(box.querySelectorAll("th"), (th) => th.textContent?.trim()).filter(Boolean).join(", "));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [children]);

  let label: string;
  if (kind === "code") label = t("content.codeAria");
  else label = columns ? t("content.tableAria", { columns }) : t("content.tableUnnamedAria");

  return (
    <Box
      ref={ref}
      role={overflows ? "region" : undefined}
      aria-label={overflows ? label : undefined}
      tabIndex={overflows ? 0 : undefined}
      sx={{ overflowX: "auto", my: 1 }}
    >
      {children}
    </Box>
  );
}

// memo: the guide search sits beside a chapter, and a long chapter must not be parsed again on every key.
export const MarkdownView = memo(function MarkdownView({ markdown, onNavigate }: MarkdownViewProps) {
  const { t } = useTranslation("help");
  const components = useMemo<Components>(
    () => ({
      ...HEADINGS,
      a({ href, children }) {
        const chapter = href ? CHAPTER_LINK.exec(href) : null;
        if (chapter) {
          return (
            <a
              href={`/help/${chapter[1]}`}
              onClick={(event) => {
                // A modified click opens a new tab or window: the browser's job.
                if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                onNavigate(chapter[1], chapter[2] || undefined);
              }}
            >
              {children}
            </a>
          );
        }
        return (
          <a href={href} target="_blank" rel="noopener noreferrer">
            {children}
            {href && OTHER_SITE.test(href) && <>{" "}<span style={visuallyHidden}>{t("content.opensNewTab")}</span></>}
          </a>
        );
      },
      table({ children }) {
        return (
          <ScrollRegion kind="table">
            <table>{children}</table>
          </ScrollRegion>
        );
      },
      pre({ children }) {
        return (
          <ScrollRegion kind="code">
            <pre>{children}</pre>
          </ScrollRegion>
        );
      },
      img({ src, alt }) {
        return (
          <Box
            component="img"
            src={typeof src === "string" ? rewriteImageSrc(src) : undefined}
            alt={alt ?? ""}
            loading="lazy"
            sx={{ maxWidth: "100%", height: "auto", display: "block", my: 1, border: 1, borderColor: "divider", boxSizing: "border-box" }}
          />
        );
      }
    }),
    [onNavigate, t]
  );

  return (
    <Box
      sx={{
        overflowWrap: "anywhere",
        "& table": { borderCollapse: "collapse" },
        // break-word, not anywhere: a wide table scrolls instead of squeezing its columns to single letters.
        "& th, & td": { border: 1, borderColor: "divider", px: 1, py: 0.5, textAlign: "start", overflowWrap: "break-word", verticalAlign: "top" },
        "& th": { bgcolor: "action.hover" },
        "& code": { fontFamily: monospaceFontFamily },
        "& pre": { m: 0 }
      }}
    >
      <Markdown remarkPlugins={REMARK_PLUGINS} components={components}>{markdown}</Markdown>
    </Box>
  );
});
