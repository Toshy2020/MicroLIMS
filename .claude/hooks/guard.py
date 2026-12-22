#!/usr/bin/env python3
"""PreToolUse guard (CLAUDE.md Rule 7.12): asks the user before an action the constitution forbids by default.

Asks, never denies, because each rule allows the action when the user wants it:
  - git commit/push that skips hooks (--no-verify, commit -n, core.hooksPath) - Rule 7.6
  - editing a migration that is already on origin/main                        - Rule 7.4
  - editing the ESLint configuration or a debt baseline by hand               - Rules 6.1 and 4
"""
import json
import os
import re
import shlex
import subprocess
import sys

MIGRATION = re.compile(r"^backend/MicroLIMS\.Persistence/Migrations/\d{14}_.+\.cs$")
FRONTEND_GUARDS = re.compile(r"^frontend/(eslint(\.i18n)?\.config\.js|(test|i18n)-debt-baseline\.json)$")
SEPARATORS = {";", "&&", "||", "|", "&", "(", ")"}
GIT_OPTIONS_WITH_VALUE = {"-C", "-c", "--git-dir", "--work-tree", "--namespace"}
COMMIT_OPTIONS_WITH_VALUE = set("mFCct")  # short options whose value may contain an "n"


def ask(reason):
    json.dump({"hookSpecificOutput": {
        "hookEventName": "PreToolUse",
        "permissionDecision": "ask",
        "permissionDecisionReason": reason,
    }}, sys.stdout)
    sys.exit(0)


def commands(text):
    """Split a shell line into word lists. Quoted text stays one word, so a commit message never matches."""
    text = text.replace("\\\n", " ")
    try:
        lexer = shlex.shlex(text.replace("\n", " ; "), posix=True, punctuation_chars=True)
        lexer.whitespace_split = True
        lexer.commenters = ""
        words = list(lexer)
    except ValueError:  # unbalanced quotes, usually a heredoc
        words = text.split("<<")[0].split()
    current = []
    for word in words:
        if word in SEPARATORS:
            yield current
            current = []
        else:
            current.append(word)
    yield current


def short_flag_n(word):
    if not re.match(r"^-[A-Za-z]+", word):
        return False
    for letter in word[1:]:
        if letter == "n":
            return True
        if letter in COMMIT_OPTIONS_WITH_VALUE:
            return False
    return False


def skips_hooks(words):
    names = [os.path.basename(w) for w in words]
    if "git" not in names:
        return False
    args = words[names.index("git") + 1:]
    i = 0
    while i < len(args) and args[i].startswith("-"):
        if args[i] == "-c" and i + 1 < len(args) and args[i + 1].lower().startswith("core.hookspath"):
            return True
        i += 2 if args[i] in GIT_OPTIONS_WITH_VALUE else 1
    if i >= len(args):
        return False
    verb, rest = args[i], args[i + 1:]
    if verb == "config":
        values = [w for w in rest if not w.startswith("-") and w not in ("set", "unset", "get")]
        if not values or values[0].lower() != "core.hookspath":
            return False
        if "unset" in rest or any(w.startswith("--unset") for w in rest):
            return True
        return len(values) > 1 and values[1] != ".githooks"
    if verb not in ("commit", "push"):
        return False
    # push -n is --dry-run, which is harmless.
    return "--no-verify" in rest or (verb == "commit" and any(short_flag_n(w) for w in rest))


def repo_path(file_path):
    """(repository root, path inside it with forward slashes), also inside a linked worktree."""
    folder = os.path.dirname(os.path.abspath(file_path))
    while not os.path.isdir(folder) and os.path.dirname(folder) != folder:
        folder = os.path.dirname(folder)
    result = subprocess.run(["git", "-C", folder, "rev-parse", "--show-toplevel"], capture_output=True, text=True)
    if result.returncode:
        return None, None
    root = os.path.realpath(result.stdout.strip())
    return root, os.path.relpath(os.path.realpath(file_path), root).replace(os.sep, "/")


def main():
    event = json.load(sys.stdin)
    tool, data = event.get("tool_name"), event.get("tool_input") or {}
    if tool == "Bash":
        if any(skips_hooks(words) for words in commands(data.get("command", ""))):
            ask("This skips the local gate's Git hook (CLAUDE.md Rule 7.6). Allow it only if you asked for it.")
        return
    path = data.get("file_path")
    if not path:
        return
    root, relative = repo_path(path)
    if not root:
        return
    if FRONTEND_GUARDS.match(relative):
        ask(f"{relative} holds the lint rules or a debt baseline; it must never be weakened or raised "
            "(CLAUDE.md Rules 4 and 6.1). Baselines are lowered with the npm update scripts.")
    if MIGRATION.match(relative):
        on_main = subprocess.run(["git", "-C", root, "cat-file", "-e", f"origin/main:{relative}"], capture_output=True)
        if on_main.returncode == 0:
            ask(f"{relative} is already on main and may be applied in production (CLAUDE.md Rule 7.4). "
                "Add a new migration instead, unless you want this one changed.")


if __name__ == "__main__":
    main()
