import { useCallback, useEffect, useState } from "react";

export type ChapterState =
  | { status: "loading" }
  | { status: "ready"; markdown: string }
  | { status: "error" };

const LOADING: ChapterState = { status: "loading" };

// Loads one chapter; a later id (or retry) supersedes an earlier request.
export function useChapterText(
  chapterId: string | null,
  load: (chapterId: string) => Promise<string>
): { state: ChapterState; retry(): void } {
  // The state is kept with the chapter it belongs to: just after the id changes,
  // the previous chapter's text must not be taken for the new one's.
  const [stored, setState] = useState<{ chapterId: string | null; state: ChapterState }>({ chapterId, state: LOADING });
  const state = stored.chapterId === chapterId ? stored.state : LOADING;
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (chapterId === null) return;
    let current = true;
    setState({ chapterId, state: LOADING });
    load(chapterId).then(
      (markdown) => {
        if (current) setState({ chapterId, state: { status: "ready", markdown } });
      },
      () => {
        if (current) setState({ chapterId, state: { status: "error" } });
      }
    );
    return () => {
      current = false;
    };
  }, [chapterId, load, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { state, retry };
}
