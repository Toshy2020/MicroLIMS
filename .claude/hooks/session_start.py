#!/usr/bin/env python3
"""SessionStart hook: switches on the pre-push gate and says what the gate still needs on this machine.

Prints only when something was changed or is missing; what it prints is added to Claude's context.
"""
import os
import shutil
import subprocess


def git(*args):
    return subprocess.run(["git", *args], capture_output=True, text=True)


def main():
    root = git("rev-parse", "--show-toplevel").stdout.strip()
    if not root or not os.path.isfile(os.path.join(root, ".githooks", "pre-push")):
        return
    current = git("config", "core.hooksPath").stdout.strip()
    if not current:
        if git("config", "core.hooksPath", ".githooks").returncode == 0:
            print("Pre-push gate activated for this clone (core.hooksPath = .githooks, CLAUDE.md Rule 7.6).")
        else:
            print("WARNING: could not activate the pre-push gate. Run: git config core.hooksPath .githooks")
    elif os.path.normcase(os.path.abspath(os.path.join(root, current))) != os.path.normcase(
            os.path.abspath(os.path.join(root, ".githooks"))):
        print(f"WARNING: core.hooksPath is '{current}', so the pre-push gate is off (CLAUDE.md Rule 7.6). Tell the user.")
    missing = [name for name, found in (
        ("PowerShell 7 (pwsh)", shutil.which("pwsh")),
        ("dotnet-ef", shutil.which("dotnet-ef")
            or os.path.isfile(os.path.expanduser("~/.dotnet/tools/dotnet-ef"))
            or os.path.isfile(os.path.expanduser("~/.dotnet/tools/dotnet-ef.exe"))),
    ) if not found]
    if missing:
        print(f"WARNING: missing for scripts/gate/gate.ps1: {', '.join(missing)}. "
              "Install before claiming work is done or pushing (CLAUDE.md Rule 7.6).")


if __name__ == "__main__":
    main()
