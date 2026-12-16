# Shared by gate.ps1 and check-push.ps1. Dot-source it; it defines functions only.
#
# Which gate parts a change needs. Keep this in step with .github/workflows/ci.yml:
# a path that CI checks in a job must map to the part that runs that job's steps.

Set-StrictMode -Version Latest

function Get-RepoRoot {
    $root = (& git rev-parse --show-toplevel 2>$null)
    if (-not $root) { throw "Not inside a git work tree." }
    return [System.IO.Path]::GetFullPath($root.Trim())
}

# Per-worktree location, inside the git directory: never committed, never shared between worktrees.
function Get-GateResultPath {
    $p = (& git rev-parse --git-path gate-result.json).Trim()
    return [System.IO.Path]::GetFullPath($p)
}

function Get-GateLogDirectory {
    $p = (& git rev-parse --git-path gate-logs).Trim()
    $full = [System.IO.Path]::GetFullPath($p)
    New-Item -ItemType Directory -Force -Path $full | Out-Null
    return $full
}

# Maps changed paths to gate parts. Paths that no CI job checks (docs/, CLAUDE.md, briefs) need no part.
function Get-RequiredParts([string[]] $Paths) {
    $parts = [System.Collections.Generic.SortedSet[string]]::new()
    foreach ($raw in $Paths) {
        if (-not $raw) { continue }
        $p = $raw.Replace('\', '/')
        switch -Regex ($p) {
            '^frontend/'                          { [void]$parts.Add('frontend'); break }
            '^backend/'                           { [void]$parts.Add('backend'); break }
            '^agent/'                             { [void]$parts.Add('agent'); break }
            '^(documents/|scripts/docs/|tools/screenshots/)' { [void]$parts.Add('docs'); break }
            # CI configuration or the gate itself: everything CI runs must be re-proved.
            '^(\.github/|scripts/gate/)'          { 'frontend', 'backend', 'docs' | ForEach-Object { [void]$parts.Add($_) }; break }
            default { }
        }
    }
    return @($parts)
}

# Files changed between the merge base with origin/main and $Commit (and, with -IncludeWorkingTree,
# the uncommitted ones too).
function Get-ChangedPaths([string] $Commit = 'HEAD', [switch] $IncludeWorkingTree) {
    $base = (& git merge-base origin/main $Commit 2>$null)
    if (-not $base) { throw "No merge base with origin/main. Run: git fetch origin" }
    $paths = @(& git diff --name-only $base.Trim() $Commit)
    if ($IncludeWorkingTree) {
        $paths += @(& git diff --name-only)
        $paths += @(& git diff --name-only --cached)
        $paths += @(& git ls-files --others --exclude-standard)
    }
    return @($paths | Where-Object { $_ } | Sort-Object -Unique)
}
