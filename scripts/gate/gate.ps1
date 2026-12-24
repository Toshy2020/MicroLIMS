<#
.SYNOPSIS
    Local gate: runs the same checks as .github/workflows/ci.yml for the parts a change touches,
    and records the result for the exact commit it checked.

.DESCRIPTION
    "Done" means this gate passed. The pre-push hook (.githooks/pre-push) refuses a push unless
    this gate passed on the commit being pushed, with a clean working tree, covering every part the
    change touches (see gate-common.ps1, Get-RequiredParts).

    Parts:
      frontend  npm ci (when needed), lint, debt:check, i18n:check, tsc -b, the FULL Vitest suite,
                build, service-worker check - every step of CI's frontend job.
      backend   restore, Release build, the full test suite WITHOUT a database (CI run 1, failures = 0),
                EF migration drift.
      agent     Instrument Agent build and tests.
      docs      document checker tests, document checks, generated-manual check, screenshot tool tests.

    PostgreSQL (CI run 2) is opt-in. CI always runs it; run it locally for regulated changes
    (CLAUDE.md section 2):
      -Postgres                 the full suite against PostgreSQL; fails on any failure and on any
                                skipped test except the LDAP container tests (no LDAP container on Windows).
      -PostgresFilter <filter>  a targeted run (dotnet test --filter), recorded as targeted, not full.
    The connection comes from MICROLIMS_TEST_POSTGRES (a maintenance database, see CLAUDE.md).
    If MICROLIMS_TEST_PG_DATA names a stopped local cluster, the gate starts it and stops it again.

    Logs: <git dir>/gate-logs/<part>-<step>.log. Result: <git dir>/gate-result.json (per worktree).

.EXAMPLE
    pwsh scripts/gate/gate.ps1                       # parts chosen from the diff against origin/main
    pwsh scripts/gate/gate.ps1 -Parts frontend       # one part
    pwsh -Command "scripts/gate/gate.ps1 -Parts frontend,docs"   # several parts, from bash
    pwsh scripts/gate/gate.ps1 -Postgres             # plus the full PostgreSQL run
    pwsh scripts/gate/gate.ps1 -PostgresFilter "FullyQualifiedName~Stability"
#>
[CmdletBinding()]
param(
    [ValidateSet('auto', 'all', 'frontend', 'backend', 'agent', 'docs')]
    [string[]] $Parts = @('auto'),
    [switch] $Postgres,
    [string] $PostgresFilter,
    # Skip npm ci even when node_modules looks stale.
    [switch] $SkipInstall,
    # Vitest workers and MSBuild nodes. Keep low on a shared 32 GB machine.
    [int] $Workers = 2,
    # Pass the same value to build and test (CLAUDE.md section 2). Use when obj/ folders are locked.
    [string] $ArtifactsPath
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'gate-common.ps1')

$root = Get-RepoRoot
Set-Location $root
$logDir = Get-GateLogDirectory
$startedUtc = [DateTime]::UtcNow
$head = (& git rev-parse HEAD).Trim()
$branch = (& git branch --show-current).Trim()
$dirty = [bool](& git status --porcelain)

# ---- which parts -------------------------------------------------------------------------------
$required = @(Get-RequiredParts (Get-ChangedPaths -IncludeWorkingTree))
$selected = switch ($true) {
    { $Parts -contains 'all' }  { @('frontend', 'backend', 'agent', 'docs'); break }
    { $Parts -contains 'auto' } { $required; break }
    default                     { $Parts }
}
$selected = @($selected | Sort-Object -Unique)
if (($Postgres -or $PostgresFilter) -and $selected -notcontains 'backend') { $selected += 'backend' }

if ($selected.Count -eq 0) {
    Write-Host "Nothing to check: the change touches no path that CI checks (required parts: none)."
}

# ---- environment --------------------------------------------------------------------------------
$dotnet = Get-Command dotnet -ErrorAction SilentlyContinue
# Global tools such as dotnet-ef need DOTNET_ROOT when dotnet is a per-user install.
# On Linux /usr/bin/dotnet is a link, so follow it to the real install folder.
if ($dotnet -and -not $env:DOTNET_ROOT) {
    $target = (Get-Item -Force $dotnet.Source).ResolveLinkTarget($true)
    $env:DOTNET_ROOT = Split-Path $(if ($target) { $target.FullName } else { $dotnet.Source })
}
$env:DOTNET_NOLOGO = 'true'
$env:DOTNET_CLI_TELEMETRY_OPTOUT = 'true'

# ---- step runner --------------------------------------------------------------------------------
$results = [ordered]@{}

function Invoke-GateStep {
    param([string] $Part, [string] $Name, [string] $Dir, [string] $Exe, [string[]] $Arguments,
          [hashtable] $Environment = @{})
    $log = Join-Path $logDir "$Part-$Name.log"
    Set-Content -Path $log -Value "> $Exe $($Arguments -join ' ')   (in $Dir)" -Encoding utf8
    $saved = @{}
    foreach ($k in $Environment.Keys) {
        $saved[$k] = [Environment]::GetEnvironmentVariable($k)
        [Environment]::SetEnvironmentVariable($k, $Environment[$k])
    }
    $watch = [Diagnostics.Stopwatch]::StartNew()
    Write-Host ("  {0,-10} {1,-14} " -f $Part, $Name) -NoNewline
    Push-Location $Dir
    try {
        $ErrorActionPreference = 'Continue'
        & $Exe @Arguments 2>&1 | Out-File -FilePath $log -Append -Encoding utf8
        $code = $LASTEXITCODE
    } catch {
        $_ | Out-File -FilePath $log -Append -Encoding utf8
        $code = 1
    } finally {
        Pop-Location
        foreach ($k in $saved.Keys) { [Environment]::SetEnvironmentVariable($k, $saved[$k]) }
    }
    $watch.Stop()
    $ok = ($code -eq 0)
    $secs = [int]$watch.Elapsed.TotalSeconds
    if ($ok) { Write-Host "pass  (${secs}s)" -ForegroundColor Green }
    else {
        Write-Host "FAIL  (${secs}s, exit $code) - log: $log" -ForegroundColor Red
        Get-Content $log -Tail 30 | ForEach-Object { Write-Host "      $_" }
    }
    $results["$Part/$Name"] = [ordered]@{ part = $Part; step = $Name; ok = $ok; seconds = $secs; log = $log }
    return $ok
}

function Add-GateNote([string] $Part, [string] $Name, [bool] $Ok, [string] $Detail) {
    $color = if ($Ok) { 'Green' } else { 'Red' }
    Write-Host ("  {0,-10} {1,-14} {2}" -f $Part, $Name, $Detail) -ForegroundColor $color
    $results["$Part/$Name"] = [ordered]@{ part = $Part; step = $Name; ok = $Ok; seconds = 0; detail = $Detail }
}

# npm ci only when node_modules is missing or older than the lock file.
function Test-NeedsInstall([string] $Dir) {
    if ($SkipInstall) { return $false }
    $marker = Join-Path $Dir 'node_modules/.package-lock.json'
    if (-not (Test-Path $marker)) { return $true }
    return (Get-Item (Join-Path $Dir 'package-lock.json')).LastWriteTimeUtc -gt (Get-Item -Force $marker).LastWriteTimeUtc
}

# Reads a TRX file: counts plus the names of tests that did not execute.
function Read-Trx([string] $Path) {
    [xml] $x = Get-Content -Raw $Path
    $ns = @{ t = 'http://microsoft.com/schemas/VisualStudio/TeamTest/2010' }
    $c = (Select-Xml -Xml $x -XPath '//t:Counters' -Namespace $ns).Node
    $notRun = @(Select-Xml -Xml $x -XPath "//t:UnitTestResult[@outcome='NotExecuted']" -Namespace $ns |
        ForEach-Object { $_.Node.testName })
    [pscustomobject]@{
        Total = [int]$c.total; Executed = [int]$c.executed; Passed = [int]$c.passed
        Failed = [int]$c.failed; NotRun = $notRun
    }
}

$buildArgs = @()
if ($ArtifactsPath) { $buildArgs = @('--artifacts-path', $ArtifactsPath) }
$trxDir = Join-Path $logDir 'TestResults'
$startedPostgres = $false
$u = $null
$failedParts = [System.Collections.Generic.List[string]]::new()

Write-Host "Gate on $branch @ $($head.Substring(0, 8))$(if ($dirty) { ' (UNCOMMITTED CHANGES - the result cannot be used to push)' })"
Write-Host "Required by the change: $(if ($required) { $required -join ', ' } else { 'none' }). Running: $(if ($selected) { $selected -join ', ' } else { 'none' })$(if ($Postgres) { ' + PostgreSQL (full)' } elseif ($PostgresFilter) { ' + PostgreSQL (targeted)' })"

try {
    # ---- frontend ---------------------------------------------------------------------------------
    if ($selected -contains 'frontend') {
        $fe = Join-Path $root 'frontend'
        $ok = $true
        if (Test-NeedsInstall $fe) { $ok = Invoke-GateStep frontend install $fe npm @('ci') }
        if ($ok) {
            # Independent checks: run them all so one run shows every failure.
            $steps = @(
                @('lint',  'npm', @('run', 'lint')),
                @('debt',  'npm', @('run', 'debt:check')),
                @('contrast', 'npm', @('run', 'contrast:check')),
                @('i18n',  'npm', @('run', 'i18n:check')),
                @('tsc',   'npx', @('tsc', '-b')),
                @('vitest','npx', @('vitest', 'run', "--maxWorkers=$Workers")),
                @('build', 'npm', @('run', 'build')),
                @('sw',    'node', @('scripts/check-sw.mjs'))
            )
            foreach ($s in $steps) {
                # The service-worker check reads the build output.
                if ($s[0] -eq 'sw' -and -not $results['frontend/build'].ok) { continue }
                if (-not (Invoke-GateStep frontend $s[0] $fe $s[1] $s[2])) { $ok = $false }
            }
        }
        if (-not $ok) { $failedParts.Add('frontend') }
    }

    # ---- docs -------------------------------------------------------------------------------------
    if ($selected -contains 'docs') {
        $ok = $true
        $checkerTests = @(Get-ChildItem (Join-Path $root 'scripts/docs') -Filter '*.test.mjs' | ForEach-Object { $_.FullName })
        if (-not (Invoke-GateStep docs checker-tests $root node (@('--test') + $checkerTests))) { $ok = $false }
        if (-not (Invoke-GateStep docs documents $root node @('scripts/docs/check-documents.mjs', 'documents'))) { $ok = $false }
        if (-not (Invoke-GateStep docs manual $root node @('scripts/docs/build-manual.mjs', '--check'))) { $ok = $false }
        $shots = Join-Path $root 'tools/screenshots'
        $env:PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = '1'
        $installed = $true
        if (Test-NeedsInstall $shots) { $installed = Invoke-GateStep docs shots-install $shots npm @('ci') }
        if (-not $installed -or -not (Invoke-GateStep docs shots-tests $shots npm @('test'))) { $ok = $false }
        if (-not $ok) { $failedParts.Add('docs') }
    }

    # ---- backend ----------------------------------------------------------------------------------
    if ($selected -contains 'backend') {
        # Test-only signing key, per run, never written anywhere (CI does the same).
        $bytes = [byte[]]::new(48); [Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
        $env:Jwt__Key = [Convert]::ToBase64String($bytes)

        $ok = (Invoke-GateStep backend restore $root dotnet @('restore', 'backend/MicroLIMS.sln')) -and
              (Invoke-GateStep backend build $root dotnet (@('build', 'backend/MicroLIMS.sln', '--configuration', 'Release', '--no-restore', "-m:$Workers") + $buildArgs))

        if ($ok) {
            # CI run 1: no database. Every [PostgresFact] must report Skipped, nothing may fail.
            $unitTrx = Join-Path $trxDir 'unit.trx'
            Remove-Item $unitTrx -ErrorAction SilentlyContinue
            $noDb = @{ MICROLIMS_TEST_POSTGRES = $null; MICROLIMS_TEST_LDAP = $null }
            $ran = Invoke-GateStep backend tests-no-db $root dotnet (@('test', 'backend/MicroLIMS.Tests/MicroLIMS.Tests.csproj',
                '--configuration', 'Release', '--no-build', '--logger', 'trx;LogFileName=unit.trx', '--results-directory', $trxDir) + $buildArgs) $noDb
            if (Test-Path $unitTrx) {
                $u = Read-Trx $unitTrx
                Add-GateNote backend run-1-counts ($ran -and $u.Failed -eq 0) "total $($u.Total), passed $($u.Passed), failed $($u.Failed), skipped $($u.NotRun.Count)"
            }
            if (-not $ran) { $ok = $false }

            # CI job "EF migration drift". Design-time only; the connection string is unreachable on purpose.
            $efArgs = @('ef', 'migrations', 'has-pending-model-changes', '--project', 'backend/MicroLIMS.Persistence',
                        '--startup-project', 'backend/MicroLIMS.API', '--configuration', 'Release')
            if (-not $ArtifactsPath) { $efArgs += '--no-build' }
            if (-not (Invoke-GateStep backend migrations $root dotnet $efArgs @{ ConnectionStrings__Default = 'Host=127.0.0.1;Port=1;Database=unused;Username=unused;Timeout=1' })) { $ok = $false }

            # CI run 2, opt-in.
            if ($Postgres -or $PostgresFilter) {
                $mode = if ($Postgres) { 'postgres' } else { 'postgres-targeted' }
                if (-not $env:MICROLIMS_TEST_POSTGRES) {
                    Add-GateNote backend $mode $false 'MICROLIMS_TEST_POSTGRES is not set (see CLAUDE.md section 2)'
                    $ok = $false
                } else {
                    $port = if ($env:MICROLIMS_TEST_POSTGRES -match 'Port=(\d+)') { [int]$Matches[1] } else { 5432 }
                    $listening = (Test-NetConnection 127.0.0.1 -Port $port -WarningAction SilentlyContinue -InformationLevel Quiet)
                    if (-not $listening -and $env:MICROLIMS_TEST_PG_DATA) {
                        $pgCtl = Get-Command pg_ctl -ErrorAction SilentlyContinue
                        $pgCtlPath = if ($pgCtl) { $pgCtl.Source } else { (Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\pg_ctl.exe' -ErrorAction SilentlyContinue | Select-Object -Last 1).FullName }
                        if ($pgCtlPath) {
                            Remove-Item (Join-Path $env:MICROLIMS_TEST_PG_DATA 'postmaster.pid') -ErrorAction SilentlyContinue
                            Start-Process $pgCtlPath -ArgumentList 'start', '-D', $env:MICROLIMS_TEST_PG_DATA, '-l', (Join-Path $logDir 'postgres-server.log'), '-o', "`"-p $port -c listen_addresses=127.0.0.1`"" -WindowStyle Hidden -Wait
                            $script:startedPostgres = $pgCtlPath
                            for ($i = 0; $i -lt 30 -and -not $listening; $i++) {
                                Start-Sleep 1
                                $listening = (Test-NetConnection 127.0.0.1 -Port $port -WarningAction SilentlyContinue -InformationLevel Quiet)
                            }
                        }
                    }
                    if (-not $listening) {
                        Add-GateNote backend $mode $false "nothing listens on port $port (set MICROLIMS_TEST_PG_DATA to let the gate start the cluster)"
                        $ok = $false
                    } else {
                        $intTrx = Join-Path $trxDir 'integration.trx'
                        Remove-Item $intTrx -ErrorAction SilentlyContinue
                        $testArgs = @('test', 'backend/MicroLIMS.Tests/MicroLIMS.Tests.csproj', '--configuration', 'Release', '--no-build',
                                      '--logger', 'trx;LogFileName=integration.trx', '--results-directory', $trxDir) + $buildArgs
                        if ($PostgresFilter) { $testArgs += @('--filter', $PostgresFilter) }
                        $ran = Invoke-GateStep backend $mode $root dotnet $testArgs
                        if (Test-Path $intTrx) {
                            $i2 = Read-Trx $intTrx
                            # No LDAP container on Windows: those (and only those) may skip.
                            $badSkips = @($i2.NotRun | Where-Object { $_ -notmatch 'Ldap' })
                            $countsOk = $ran -and $i2.Failed -eq 0 -and $badSkips.Count -eq 0
                            $detail = "total $($i2.Total), passed $($i2.Passed), failed $($i2.Failed), skipped $($i2.NotRun.Count)" +
                                $(if ($i2.NotRun.Count -gt $badSkips.Count) { " ($($i2.NotRun.Count - $badSkips.Count) LDAP container tests)" })
                            if ($badSkips.Count) { $detail += "; NOT LDAP, skipped: $(($badSkips | Select-Object -First 5) -join ', ')" }
                            if ($Postgres -and $u -and $i2.Total -ne $u.Total) { $countsOk = $false; $detail += "; run 1 discovered $($u.Total)" }
                            Add-GateNote backend "$mode-counts" $countsOk $detail
                            if (-not $countsOk) { $ok = $false }
                        }
                        if (-not $ran) { $ok = $false }
                    }
                }
            }
        }
        if (-not $ok) { $failedParts.Add('backend') }
    }

    # ---- agent ------------------------------------------------------------------------------------
    if ($selected -contains 'agent') {
        $ok = Invoke-GateStep agent tests $root dotnet @('test', 'agent/MicroLIMS.Agent.sln', '--configuration', 'Release', "-m:$Workers")
        if (-not $ok) { $failedParts.Add('agent') }
    }
}
finally {
    # Close what the gate started (standing rule: nothing left running).
    if ($selected -contains 'backend' -or $selected -contains 'agent') {
        & dotnet build-server shutdown *> $null
    }
    if ($startedPostgres) {
        & $startedPostgres stop -D $env:MICROLIMS_TEST_PG_DATA -m fast *> $null
        Write-Host "  Stopped the test PostgreSQL cluster the gate started."
    }
}

# ---- result -------------------------------------------------------------------------------------
$passedParts = @($selected | Where-Object { $failedParts -notcontains $_ })
$pgMode = if ($Postgres) { 'full' } elseif ($PostgresFilter) { "targeted: $PostgresFilter" } else { 'not run (CI runs it)' }
$allOk = ($failedParts.Count -eq 0)
$missing = @($required | Where-Object { $passedParts -notcontains $_ })

$result = [ordered]@{
    commit = $head; branch = $branch; dirty = $dirty
    startedUtc = $startedUtc.ToString('o'); finishedUtc = [DateTime]::UtcNow.ToString('o')
    required = @($required); ran = @($selected); passed = $passedParts; failed = @($failedParts)
    postgres = $pgMode; ok = $allOk; steps = $results
}
$result | ConvertTo-Json -Depth 6 | Set-Content -Path (Get-GateResultPath) -Encoding utf8

$minutes = [math]::Round(([DateTime]::UtcNow - $startedUtc).TotalMinutes, 1)
Write-Host ''
Write-Host '=== GATE SUMMARY (paste this into reports) ==='
Write-Host "Commit:     $head ($branch)$(if ($dirty) { ' + uncommitted changes' })"
Write-Host "Required:   $(if ($required) { $required -join ', ' } else { 'none' })"
Write-Host "Passed:     $(if ($passedParts) { $passedParts -join ', ' } else { 'none' })"
Write-Host "Failed:     $(if ($failedParts.Count) { $failedParts -join ', ' } else { 'none' })"
Write-Host "PostgreSQL: $pgMode"
foreach ($r in $results.Values) {
    $mark = if ($r.ok) { 'ok  ' } else { 'FAIL' }
    $extra = if ($r.Contains('detail')) { " - $($r.detail)" } else { '' }
    Write-Host ("  {0} {1}/{2}{3}" -f $mark, $r.part, $r.step, $extra)
}
Write-Host "Time:       $minutes min"
$pushable = $allOk -and -not $dirty -and $missing.Count -eq 0
Write-Host "Pushable:   $(if ($pushable) { 'yes' } elseif ($dirty) { 'no - commit first, then run the gate again' } elseif ($missing.Count) { "no - not run: $($missing -join ', ')" } else { 'no - fix the failures above' })"
Write-Host '==='

exit ([int](-not $allOk))
