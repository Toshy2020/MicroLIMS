<#
.SYNOPSIS
    Called by .githooks/pre-push. Refuses a push unless scripts/gate/gate.ps1 passed on the exact
    commit being pushed, with a clean working tree, covering every part the change touches.

    git passes "<local ref> <local sha> <remote ref> <remote sha>" lines on standard input.
    A push whose changes touch no CI-checked path (for example docs/ only) needs no gate.
#>
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'gate-common.ps1')

$zero = '0000000000000000000000000000000000000000'
$problems = [System.Collections.Generic.List[string]]::new()
$resultPath = Get-GateResultPath
$result = if (Test-Path $resultPath) { Get-Content -Raw $resultPath | ConvertFrom-Json } else { $null }

$lines = if ([Console]::IsInputRedirected) { [Console]::In.ReadToEnd() -split "`r?`n" } else { @() }
foreach ($line in $lines) {
    if (-not $line) { continue }
    $fields = $line -split '\s+'
    if ($fields.Count -lt 4) { continue }
    $localRef, $localSha = $fields[0], $fields[1]
    if ($localSha -eq $zero) { continue }   # branch deletion

    $required = @(Get-RequiredParts (Get-ChangedPaths -Commit $localSha))
    if ($required.Count -eq 0) { continue }

    $why = if (-not $result) { 'the gate has not run in this worktree' }
        elseif ($result.commit -ne $localSha) { "the last gate ran on $($result.commit.Substring(0, 8)), not on $($localSha.Substring(0, 8))" }
        elseif ($result.dirty) { 'the last gate ran with uncommitted changes' }
        else {
            $missing = @($required | Where-Object { @($result.passed) -notcontains $_ })
            if ($missing.Count) { "these parts did not pass: $($missing -join ', ')" } else { $null }
        }
    if ($why) { $problems.Add("$localRef needs the gate for $($required -join ', '): $why.") }
}

if ($problems.Count) {
    Write-Host ''
    Write-Host 'Push refused by the local gate (CLAUDE.md Rule 7.6):' -ForegroundColor Red
    $problems | ForEach-Object { Write-Host "  - $_" }
    Write-Host ''
    Write-Host '  Commit everything, then run:  pwsh scripts/gate/gate.ps1'
    Write-Host '  and push again once it reports "Pushable: yes".'
    exit 1
}
exit 0
