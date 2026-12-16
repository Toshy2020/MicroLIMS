#!/usr/bin/env python3
"""List what the user corrected or repeated in recorded Claude Code sessions for this project.

Run it at every handoff and close-out (CLAUDE.md Rule 7.7): each correction is either fixed in the
session, or recorded in docs/process/lessons-learned.md, or turned into a check. It replaces the
jq-based transcript scan, which never ran on Windows because jq is not installed.

Usage:
    python scripts/ai/session-corrections.py                 # newest session of this project
    python scripts/ai/session-corrections.py --all           # every recorded session
    python scripts/ai/session-corrections.py --session <id>  # one session (id prefix is enough)

Transcripts are read from ~/.claude/projects/<project folder>/*.jsonl. Nothing is written or sent.
"""

import argparse
import glob
import json
import os
import re
import sys

# A message that corrects, repeats or reports a failure. Deliberately broad: read the list.
SIGNAL = re.compile(
    r"\b(wrong|again|still|not working|doesn.?t work|didn.?t|did not|why|broken|red|failed|fail|"
    r"missing|forgot|not what|never|stop|don.?t|mistake|incorrect|instead|should(n.?t)?|"
    r"always|keep|close|end any|fix it)\b",
    re.IGNORECASE,
)


def project_dir():
    # The main checkout, also when run from a linked worktree.
    import subprocess
    common = subprocess.run(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
                            capture_output=True, text=True, check=True).stdout.strip()
    root = os.path.normpath(os.path.dirname(common))
    # Claude Code names the folder after the path: I:\MicroLIMS -> I--MicroLIMS.
    name = re.sub(r"[^A-Za-z0-9]", "-", root)
    path = os.path.join(os.path.expanduser("~"), ".claude", "projects", name)
    if not os.path.isdir(path):
        sys.exit(f"No recorded sessions at {path}. Run this from the project root.")
    return path


def user_messages(path):
    for line in open(path, encoding="utf-8", errors="ignore"):
        try:
            o = json.loads(line)
        except ValueError:
            continue
        if o.get("type") != "user" or o.get("isMeta") or o.get("isSidechain"):
            continue
        content = o.get("message", {}).get("content")
        if isinstance(content, list):
            content = " ".join(
                b.get("text", "") for b in content if isinstance(b, dict) and b.get("type") == "text"
            )
        if not isinstance(content, str):
            continue
        text = content.strip()
        # Skip tool results, command wrappers and long pasted prompts (handoff resumes).
        if not text or text.startswith("<") or len(text) > 1200:
            continue
        yield o.get("timestamp", "")[:16].replace("T", " "), text.replace("\n", " ")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--all", action="store_true")
    parser.add_argument("--session")
    args = parser.parse_args()

    files = sorted(glob.glob(os.path.join(project_dir(), "*.jsonl")), key=os.path.getmtime)
    if args.session:
        files = [f for f in files if os.path.basename(f).startswith(args.session)]
    elif not args.all:
        files = files[-1:]
    if not files:
        sys.exit("No matching session.")

    seen = {}
    for f in files:
        sid = os.path.basename(f)[:8]
        for when, text in user_messages(f):
            key = text[:100].lower()
            seen.setdefault(key, []).append((when, sid, text))

    # Short replies ("continue", "yes") repeat by nature; only longer repeats count.
    hits = [(v[0], len(v)) for v in seen.values()
            if SIGNAL.search(v[0][2]) or (len(v) > 1 and len(v[0][2]) > 20)]
    hits.sort(key=lambda h: h[0][0])
    print(f"{len(files)} session(s), {len(hits)} message(s) that correct, repeat or report a failure:\n")
    for (when, sid, text), times in hits:
        repeat = f"  [said {times}x]" if times > 1 else ""
        print(f"- {when} {sid}: {text[:300]}{repeat}")
    print("\nFor each: fixed in the session, recorded in docs/process/lessons-learned.md, or turned into a check?")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
