param(
  [switch]$DryRun,
  [switch]$Resume
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$manifestPath = Join-Path $PSScriptRoot 'mvp-manifest.json'
$manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
$jobs = @($manifest.jobs)
$jobIds = @($jobs | ForEach-Object { $_.id })
if ($jobs.Count -ne 10 -or $jobIds[0] -ne 'CI-0' -or (@($jobIds | Select-Object -Unique)).Count -ne 10) {
  throw 'Manifest must contain unique CI-0 and MVP-1 through MVP-9 jobs.'
}
foreach ($job in $jobs) {
  foreach ($dependency in $job.dependsOn) {
    if ($jobIds -notcontains $dependency -or [array]::IndexOf($jobIds, $dependency) -ge [array]::IndexOf($jobIds, $job.id)) {
      throw "Invalid dependency $dependency for $($job.id)."
    }
  }
  if (-not $job.references -or -not $job.given -or -not $job.when -or -not $job.then -or -not $job.outOfScope) {
    throw "Incomplete manifest entry $($job.id)."
  }
}

$required = @('codex.cmd', 'node.exe', 'npm.cmd', 'git.exe')
$missing = @($required | Where-Object { -not (Get-Command $_ -ErrorAction SilentlyContinue) })
$dockerAvailable = [bool](Get-Command docker.exe -ErrorAction SilentlyContinue)
$pgBin = 'C:\Program Files\PostgreSQL\17\bin'
$localPostgresAvailable = (Test-Path (Join-Path $pgBin 'pg_ctl.exe')) -and (Test-Path (Join-Path $pgBin 'initdb.exe'))
$codexPackaged = 'C:\Program Files\WindowsApps\OpenAI.Codex_26.1209.5187.0_x64__2p2nqsd0c76g0\app\resources\codex.exe'
$codexBin = if (Test-Path $codexPackaged) { $codexPackaged } else { 'codex.cmd' }
if ($DryRun) {
  Write-Host "Worktree: $repo"
  Write-Host "Branch: $(git -C $repo branch --show-current)"
  Write-Host "Jobs: $($jobIds -join ' -> ')"
  Write-Host "Prerequisites missing: $(if ($missing.Count) { $missing -join ', ' } else { 'none' })"
  Write-Host "Database backends: Docker=$dockerAvailable; isolated local PostgreSQL 17=$localPostgresAvailable"
  Write-Host 'Dry-run: no Codex, database, test, commit or network action was started.'
  exit 0
}

$stateDir = Join-Path $repo '.mvp-runner'
New-Item -ItemType Directory -Force -Path $stateDir | Out-Null
$logPath = Join-Path $stateDir 'runner.log'
$checkpointPath = Join-Path $stateDir 'checkpoint.json'
$lockPath = Join-Path $stateDir 'runner.lock'
$lock = $null
$currentJob = 'PRECHECK'
function Write-Log([string]$message) {
  $line = "$(Get-Date -Format o) $message"
  Add-Content -LiteralPath $logPath -Value $line -Encoding UTF8
  Write-Host $line
}
function Invoke-Logged([string]$label, [string]$file, [string]$arguments, [int]$timeoutMinutes, [string]$inputFile = '') {
  $stamp = "$(Get-Date -Format yyyyMMdd-HHmmss)-$($label -replace '[^a-zA-Z0-9-]', '-')"
  $stdout = Join-Path $stateDir "$stamp.stdout.log"
  $stderr = Join-Path $stateDir "$stamp.stderr.log"
  Write-Log "START $label :: $file $arguments"
  $options = @{
    FilePath = $file
    ArgumentList = $arguments
    WorkingDirectory = $repo
    RedirectStandardOutput = $stdout
    RedirectStandardError = $stderr
    PassThru = $true
    WindowStyle = 'Hidden'
  }
  if ($inputFile) { $options.RedirectStandardInput = $inputFile }
  $process = Start-Process @options
  $finished = $process.WaitForExit($timeoutMinutes * 60000)
  if (-not $finished) {
    & taskkill.exe /PID $process.Id /T /F | Out-Null
    Write-Log "TIMEOUT $label pid=$($process.Id) stdout=$stdout stderr=$stderr"
    return $false
  }
  Write-Log "EXIT $label code=$($process.ExitCode) stdout=$stdout stderr=$stderr"
  return ($process.ExitCode -eq 0)
}
function Run-Checks([string]$jobId) {
  $checks = @(
    @('lint', 'run lint', 15),
    @('typecheck', 'run typecheck', 15),
    @('build', 'run build', 20),
    @('playwright', 'run test:e2e', 30)
  )
  foreach ($check in $checks) {
    if (-not (Invoke-Logged "$jobId-$($check[0])" 'npm.cmd' $check[1] $check[2])) { return $false }
  }
  return $true
}
function Test-TestIntegrity([string]$jobId) {
  & git.exe -C $repo diff --quiet ab6ace6 -- tests/e2e/srs-editor.spec.ts
  if ($LASTEXITCODE -ne 0) { Write-Log 'BLOCK baseline Playwright test file changed'; return $false }
  & git.exe -C $repo diff --quiet HEAD -- scripts/mvp-manifest.json scripts/run-mvp.ps1
  if ($LASTEXITCODE -ne 0) { Write-Log 'BLOCK runner or manifest changed by job'; return $false }
  if ($jobId -eq 'CI-0') {
    $paths = @(& git.exe -C $repo status --porcelain=v1 --untracked-files=all | ForEach-Object { $_.Substring(3) })
    $workflows = @(Get-ChildItem (Join-Path $repo '.github/workflows') -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -in @('.yml', '.yaml') })
    if ($workflows.Count -eq 0 -or $paths.Count -eq 0 -or @($paths | Where-Object { -not $_.StartsWith('.github/workflows/') }).Count -gt 0) {
      Write-Log "BLOCK CI-0 changed non-workflow paths: $($paths -join ', ')"
      return $false
    }
  }
  $deleted = @(& git.exe -C $repo diff --name-only --diff-filter=D HEAD -- tests)
  if ($deleted.Count -gt 0) { Write-Log "BLOCK deleted tests: $($deleted -join ', ')"; return $false }
  $baseline = @(
    'tracks real section progress and restores the saved document',
    'adds, edits, deletes, and validates requirements by code',
    'keeps unsaved content visible when saving fails',
    'server rejects duplicate codes and unknown section IDs',
    'server reopens changed completed content even when the client claims completed'
  )
  $original = Get-Content -LiteralPath (Join-Path $repo 'tests/e2e/srs-editor.spec.ts') -Raw
  foreach ($name in $baseline) {
    if (-not $original.Contains($name)) { Write-Log "BLOCK baseline test removed: $name"; return $false }
  }
  if ($jobId -ne 'CI-0') {
    $matching = @(Get-ChildItem (Join-Path $repo 'tests/e2e') -Filter '*.spec.ts' -Recurse | Select-String -Pattern ([regex]::Escape($jobId)))
    if ($matching.Count -eq 0) { Write-Log "BLOCK acceptance test marker missing for $jobId"; return $false }
  }
  return $true
}

try {
  $lock = [IO.File]::Open($lockPath, [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
  Write-Log "RUNNER pid=$PID branch=$(git -C $repo branch --show-current)"
  if ((& git.exe -C $repo branch --show-current) -ne 'mvp/auto') { throw 'Expected mvp/auto branch.' }
  if ($missing.Count) { throw "Missing prerequisites: $($missing -join ', '). Install them before -Resume." }
  if (-not $dockerAvailable -and -not $localPostgresAvailable) { throw 'Neither Docker nor local PostgreSQL 17 is available.' }
  if (-not (Invoke-Logged 'node-version' 'node.exe' '--version' 1)) { throw 'Node is unavailable.' }
  if (-not (Invoke-Logged 'codex-version' $codexBin '--version' 1)) { throw 'Codex CLI is unavailable.' }

  if (Test-Path $checkpointPath) {
    if (-not $Resume) { throw 'Checkpoint exists. Use -Resume to continue.' }
    $checkpoint = Get-Content $checkpointPath -Raw | ConvertFrom-Json
  } else {
    $checkpoint = [pscustomobject]@{ branch = 'mvp/auto'; completed = @(); commits = @{} }
  }
  if ($checkpoint.branch -ne 'mvp/auto') { throw 'Checkpoint branch mismatch.' }
  $completed = [Collections.Generic.HashSet[string]]::new()
  foreach ($id in $checkpoint.completed) { [void]$completed.Add([string]$id) }

  $env:POSTGRES_DB = 'coai_test'
  $env:DATABASE_URL = 'postgresql://coai:coai_local_password@127.0.0.1:5432/coai_test'
  $useDocker = $false
  if ($dockerAvailable) { $useDocker = Invoke-Logged 'docker-info' 'docker.exe' 'info' 2 }
  if ($useDocker) {
    if (-not (Invoke-Logged 'postgres-start' 'docker.exe' 'compose -p coai-mvp-auto up -d --wait' 5)) { throw 'PostgreSQL container did not start.' }
  } else {
    if (-not $localPostgresAvailable) { throw 'Docker daemon and local PostgreSQL 17 are unavailable.' }
    Write-Log 'Docker unavailable; using isolated local PostgreSQL 17 for synthetic coai_test.'
    $pgData = Join-Path $stateDir 'pgdata'
    $pgLog = Join-Path $stateDir 'postgres.log'
    $pgPassword = Join-Path $stateDir 'pg-password.txt'
    $env:PGPASSWORD = 'coai_local_password'
    if (-not (Test-Path (Join-Path $pgData 'PG_VERSION'))) {
      if (Test-Path $pgData) { throw 'Local PostgreSQL data directory exists without PG_VERSION; inspect it before retrying.' }
      Set-Content -LiteralPath $pgPassword -Value 'coai_local_password' -NoNewline -Encoding Ascii
      if (-not (Invoke-Logged 'pg-init' (Join-Path $pgBin 'initdb.exe') "-D $pgData -U coai --locale=C --encoding=UTF8 --auth-host=scram-sha-256 --auth-local=trust --pwfile=$pgPassword" 5)) { throw 'Local PostgreSQL initdb failed.' }
      Add-Content -LiteralPath (Join-Path $pgData 'postgresql.conf') -Value "`nlisten_addresses = '127.0.0.1'`nport = 5432`n" -Encoding Ascii
    }
    if (-not (Invoke-Logged 'pg-ready' (Join-Path $pgBin 'pg_isready.exe') '-h 127.0.0.1 -p 5432' 1)) {
      if (-not (Invoke-Logged 'pg-start' (Join-Path $pgBin 'pg_ctl.exe') "-D $pgData -l $pgLog start" 5)) { throw 'Local PostgreSQL did not start.' }
    }
    $env:PGPASSWORD = 'coai_local_password'
    if (-not (Invoke-Logged 'pg-createdb' (Join-Path $pgBin 'createdb.exe') '-h 127.0.0.1 -p 5432 -U coai coai_test' 2)) {
      Write-Log 'createdb returned nonzero; db:test:prepare will verify whether coai_test already exists.'
    }
  }
  if (-not (Invoke-Logged 'npm-ci' 'npm.cmd' 'ci' 20)) { throw 'npm ci failed.' }
  if (-not (Invoke-Logged 'db-prepare' 'npm.cmd' 'run db:test:prepare' 5)) { throw 'coai_test preparation failed.' }
  if (-not (Invoke-Logged 'db-migrate' 'npm.cmd' 'run db:migrate' 5)) { throw 'coai_test migration failed.' }
  if (-not (Invoke-Logged 'db-seed' 'npm.cmd' 'run db:seed' 5)) { throw 'Synthetic seed failed.' }
  if (-not (Invoke-Logged 'browser-install' 'npx.cmd' 'playwright install chromium' 15)) { throw 'Playwright Chromium install failed.' }

  foreach ($job in $jobs) {
    $currentJob = [string]$job.id
    if ($completed.Contains($currentJob)) { Write-Log "SKIP completed $currentJob"; continue }
    foreach ($dependency in $job.dependsOn) {
      if (-not $completed.Contains([string]$dependency)) { throw "Dependency $dependency incomplete for $currentJob." }
    }
    $basePrompt = @"
Implement exactly one manifest job: $currentJob — $($job.title).
Source references: $($job.references -join ', '). The SRS source path is $($manifest.source.document). If an interpretation is unclear, inspect that document and report the ambiguity; do not invent requirements.
Scope: $($job.scope)
Out of scope: $($job.outOfScope -join '; ')
Acceptance: Given $($job.given); When $($job.when); Then $($job.then).
Read AGENTS.md and the relevant Next.js version documentation before changing code. Add meaningful Playwright acceptance coverage with $currentJob in the test name; CI-0 instead adds only the CI workflow. Preserve all existing tests and never weaken acceptance criteria. Use only synthetic data and fake AI. Do not push, merge, deploy or use real keys. Do not commit; the runner owns tests and commit. Finish with a brief change summary.
"@
    $passed = $false
    for ($attempt = 0; $attempt -le 2; $attempt++) {
      $promptPath = Join-Path $stateDir "$currentJob-attempt-$attempt.prompt.txt"
      if ($attempt -eq 0) { $prompt = $basePrompt }
      else { $prompt = "$basePrompt`nPrevious attempt did not pass runner verification. Inspect the .mvp-runner logs for $currentJob and fix the concrete failure without deleting tests or weakening acceptance. This is correction round $attempt of 2." }
      Set-Content -LiteralPath $promptPath -Value $prompt -Encoding UTF8
      # CLI rejects --sandbox together with --approve-for-me. The latter selects workspace-write
      # and routes Windows sandbox startup failures through automatic review.
      $codexOk = Invoke-Logged "$currentJob-codex-$attempt" $codexBin 'exec --approve-for-me -' ([int]$job.timeoutMinutes) $promptPath
      if (-not $codexOk) {
        Write-Log "Codex attempt $attempt failed for $currentJob"
      }
      if ($codexOk -and (Test-TestIntegrity $currentJob) -and (Run-Checks $currentJob)) {
        & git.exe -C $repo restore -- docs/evidence
        if ($LASTEXITCODE -ne 0) { throw 'Could not restore generated test evidence.' }
        if (Test-TestIntegrity $currentJob) { $passed = $true; break }
      }
      Write-Log "CHECK FAILURE $currentJob attempt=$attempt"
    }
    if (-not $passed) { throw "BLOCKED $currentJob after two correction rounds." }
    if (-not (Invoke-Logged "$currentJob-git-add" 'git.exe' 'add -A' 2)) { throw "git add failed for $currentJob." }
    if (-not (Invoke-Logged "$currentJob-git-commit" 'git.exe' "commit -m $currentJob" 2)) { throw "git commit failed for $currentJob." }
    $hash = (& git.exe -C $repo rev-parse HEAD).Trim()
    [void]$completed.Add($currentJob)
    $checkpoint = [pscustomobject]@{ branch = 'mvp/auto'; completed = @($completed); lastJob = $currentJob; lastCommit = $hash; updatedAt = (Get-Date -Format o) }
    $checkpoint | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $checkpointPath -Encoding UTF8
    Write-Log "CHECKPOINT $currentJob commit=$hash"
  }
  Write-Log 'MVP GATE PASSED: all ten jobs completed.'
  exit 0
} catch {
  Write-Log "BLOCKED job=$currentJob branch=mvp/auto reason=$($_.Exception.Message) log=$logPath"
  exit 1
} finally {
  if ($lock) { $lock.Dispose() }
}
