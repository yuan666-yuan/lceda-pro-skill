<#
.SYNOPSIS
  lceda-pro Skill 实机端到端回归脚本（v5.3 P0-3）。

.DESCRIPTION
  在隔离副本上对固定“标准样板”工程运行完整真实画布链路：
    skill_doctor -> pcb_inspect -> pcb_place(dryRun) -> pcb_route_plan ->
    pcb_route_solve(离线候选) -> pcb_route(dryRun + confirmed) ->
    pcb_pour(keepout + pour) -> pcb_stitch -> pcb_pour(rebuild) ->
    pcb_review -> run_drc -> export_gerber / export_bom / export_pnp
  支持 -SaveBaseline 保存黄金快照，后续升级前运行自动对比关键指标是否回归。
  严禁调用任何官方 autoLayout / autoRouting / ULTRA_FAST。

.EXAMPLE
  # 首次建立黄金基线
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/lceda-e2e-regression.ps1 `
    -Project "C:/boards/golden/STM32CoreBoard.eprj2" -SaveBaseline -BaselineFile "C:/boards/golden/baseline.json"

  # 升级前实机回归对比
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/lceda-e2e-regression.ps1 `
    -Project "C:/boards/golden/STM32CoreBoard.eprj2" -BaselineFile "C:/boards/golden/baseline.json"
#>
param(
  [Parameter(Mandatory = $true)][string]$Project,
  [string]$BaselineFile,
  [switch]$SaveBaseline,
  [string]$WorkDir,
  [string]$ProfileFile,
  [string]$Exe,
  [int]$MaxSignalNets = 20,
  [switch]$IncludeSync,
  [switch]$KeepCopy
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$skillRoot = Split-Path -Parent $PSScriptRoot
$runner = Join-Path $PSScriptRoot 'lceda-run.ps1'
$solver = Join-Path $PSScriptRoot 'js\pcb_route_solve.js'
$doctor = Join-Path $PSScriptRoot 'js\skill_doctor.js'

if (-not (Test-Path -LiteralPath $Project)) {
  throw "找不到标准样板工程：$Project"
}

# 1) 隔离副本（绝不污染母板）
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$stageDir = if ($WorkDir) { $WorkDir } else { Join-Path $env:TEMP "lceda_regression_$stamp" }
New-Item -ItemType Directory -Path $stageDir -Force | Out-Null
$exportDir = Join-Path $stageDir 'mfg'
New-Item -ItemType Directory -Path $exportDir -Force | Out-Null

$projItem = Get-Item -LiteralPath $Project
$copyProj = Join-Path $stageDir $projItem.Name
if ($projItem.PSIsContainer) {
  Copy-Item -LiteralPath $Project -Destination $copyProj -Recurse -Force
} else {
  Copy-Item -LiteralPath $Project -Destination $copyProj -Force
}
Write-Host "[reg] 隔离副本已创建：$copyProj" -ForegroundColor Cyan

# 2) 环境体检
$docRaw = node $doctor --live | Out-String
$docObj = $docRaw | ConvertFrom-Json
if (-not $docObj.lceda.found) {
  throw '未检测到 lceda-pro 客户端，无法执行实机回归。'
}

# 3) 建立单会话复用
$exePath = if ($Exe) { $Exe } else { $docObj.lceda.executable }
$openOut = Join-Path $stageDir 'open.json'
$openArgs = 'open --path "' + ($copyProj -replace '\\', '/') + '" --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --disable-background-timer-throttling'
$p = Start-Process -FilePath $exePath -ArgumentList $openArgs -RedirectStandardOutput $openOut -PassThru -WindowStyle Hidden
$deadline = (Get-Date).AddSeconds(90)
while ((Get-Date) -lt $deadline) {
  Start-Sleep -Milliseconds 300
  if ((Test-Path $openOut) -and (Get-Item $openOut).Length -gt 0) {
    try { $null = (Get-Content -LiteralPath $openOut -Raw -Encoding UTF8) | ConvertFrom-Json; break } catch { }
  }
  if ($p.HasExited) { break }
}
$openJson = (Get-Content -LiteralPath $openOut -Raw -Encoding UTF8) | ConvertFrom-Json
if (-not ($openJson.ok -and $openJson.value.sessionId)) {
  throw "实机 open 会话失败：$($openJson | ConvertTo-Json -Depth 5 -Compress)"
}
$sid = $openJson.value.sessionId
Write-Host "[reg] 单会话已建立：$sid" -ForegroundColor DarkGray

function Invoke-RegStep {
  param([string]$Tool, [hashtable]$ArgsMap = @{}, [string]$ArgsFilePath = $null, [int]$TimeoutMs = 180000)
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $params = @{ Tool = $Tool; Session = $sid; TimeoutMs = $TimeoutMs; KeepSession = $true }
  if ($ArgsFilePath) { $params['ArgsFile'] = $ArgsFilePath }
  else { $params['ArgsJson'] = ($ArgsMap | ConvertTo-Json -Depth 20 -Compress) }
  if ($ProfileFile) { $params['ProfileFile'] = $ProfileFile }
  if ($Exe) { $params['Exe'] = $Exe }
  Write-Host "[reg] >>> $Tool" -ForegroundColor Cyan
  $raw = & $runner @params
  $ec = $LASTEXITCODE
  $sw.Stop()
  $txt = ($raw | Out-String).Trim()
  $obj = $null
  try { $obj = $txt | ConvertFrom-Json } catch { $obj = [pscustomobject]@{ ok = $false; code = 'BAD_JSON'; raw = $txt } }
  return [pscustomobject]@{
    tool = $Tool; exitCode = $ec; ok = ($ec -eq 0 -and $obj.ok -eq $true);
    elapsedMs = $sw.ElapsedMilliseconds; result = $obj
  }
}

$report = [ordered]@{
  schema = 'lceda-e2e-regression/v1'
  timestamp = (Get-Date -Format 'o')
  skillVersion = $docObj.manifest.toolsVersion
  clientVersion = $docObj.lceda.version
  projectName = $projItem.Name
  steps = @()
  metrics = [ordered]@{}
  baselineDiff = $null
  ok = $true
}

try {
  if ($IncludeSync) {
    $st = Invoke-RegStep -Tool 'sync_to_pcb' -ArgsMap @{ force = $true }
    $report.steps += [ordered]@{ tool = $st.tool; ok = $st.ok; elapsedMs = $st.elapsedMs; code = $st.result.code }
    if (-not $st.ok) { $report.ok = $false }
  }

  $insp = Invoke-RegStep -Tool 'pcb_inspect' -ArgsMap @{ includePins = $false; includeComponents = $false }
  $report.steps += [ordered]@{ tool = 'pcb_inspect'; ok = $insp.ok; elapsedMs = $insp.elapsedMs; code = $insp.result.code }
  if (-not $insp.ok) { $report.ok = $false; throw 'pcb_inspect 失败，中止后续回归' }
  $report.metrics['copperLayers'] = $insp.result.data.boardSpec.copperLayerCount
  $report.metrics['initialRatlines'] = $insp.result.data.rats.total

  $pl = Invoke-RegStep -Tool 'pcb_place' -ArgsMap @{ dryRun = $true; save = $false }
  $report.steps += [ordered]@{ tool = 'pcb_place(dryRun)'; ok = $pl.ok; elapsedMs = $pl.elapsedMs; code = $pl.result.code }
  $report.metrics['placeOverlapAfter'] = $pl.result.data.overlap.pairs

  $rp = Invoke-RegStep -Tool 'pcb_route_plan' -ArgsMap @{ includeGeometry = $true }
  $report.steps += [ordered]@{ tool = 'pcb_route_plan'; ok = $rp.ok; elapsedMs = $rp.elapsedMs; code = $rp.result.code }
  if (-not $rp.ok) { $report.ok = $false; throw 'pcb_route_plan 失败' }

  # 离线生成普通信号网候选（严格 viaClearanceStrict:true）
  $sigNets = @($rp.result.data.netPlan | Where-Object { $_.class -eq 'signal' } | Select-Object -First $MaxSignalNets | ForEach-Object { @{ net = $_.net; widthMil = $_.targetWidthMil } })
  if ($sigNets.Count -gt 0 -and $rp.result.data.routeContext) {
    $solveInPath = Join-Path $stageDir 'solve-in.json'
    $solveOutPath = Join-Path $stageDir 'solve-out.json'
    $solveIn = @{ routeContext = $rp.result.data.routeContext; nets = $sigNets; options = @{ viaClearanceStrict = $true } }
    [IO.File]::WriteAllText($solveInPath, ($solveIn | ConvertTo-Json -Depth 20), [Text.UTF8Encoding]::new($false))
    $swS = [System.Diagnostics.Stopwatch]::StartNew()
    $solveRaw = node $solver $solveInPath | Out-String
    $swS.Stop()
    [IO.File]::WriteAllText($solveOutPath, $solveRaw, [Text.UTF8Encoding]::new($false))
    $solveObj = $solveRaw | ConvertFrom-Json
    $report.metrics['solverSolved'] = @($solveObj.solved).Count
    $report.metrics['solverTotal'] = $sigNets.Count
    $report.metrics['solverElapsedMs'] = $swS.ElapsedMilliseconds
    $report.steps += [ordered]@{ tool = 'pcb_route_solve'; ok = (@($solveObj.solved).Count -gt 0); elapsedMs = $swS.ElapsedMilliseconds; solved = @($solveObj.solved).Count; total = $sigNets.Count }

    if (@($solveObj.routes).Count -gt 0) {
      $dryArgsFile = Join-Path $stageDir 'route-dry.json'
      $applyArgsFile = Join-Path $stageDir 'route-apply.json'
      [IO.File]::WriteAllText($dryArgsFile, (@{ routes = $solveObj.routes; vias = $solveObj.vias; dryRun = $true; clearExisting = $false } | ConvertTo-Json -Depth 20 -Compress), [Text.UTF8Encoding]::new($false))
      [IO.File]::WriteAllText($applyArgsFile, (@{ routes = $solveObj.routes; vias = $solveObj.vias; dryRun = $false; confirmed = $true; save = $true; clearExisting = $false } | ConvertTo-Json -Depth 20 -Compress), [Text.UTF8Encoding]::new($false))

      $rd = Invoke-RegStep -Tool 'pcb_route' -ArgsFilePath $dryArgsFile
      $report.steps += [ordered]@{ tool = 'pcb_route(dryRun)'; ok = $rd.ok; elapsedMs = $rd.elapsedMs; code = $rd.result.code; clearanceViolations = $rd.result.data.clearance.totalViolations }
      $report.metrics['routeDryRunClearanceViolations'] = $rd.result.data.clearance.totalViolations
      if ($rd.ok) {
        $ra = Invoke-RegStep -Tool 'pcb_route' -ArgsFilePath $applyArgsFile
        $report.steps += [ordered]@{ tool = 'pcb_route(apply)'; ok = $ra.ok; elapsedMs = $ra.elapsedMs; code = $ra.result.code; lines = $ra.result.data.applied.lines; vias = $ra.result.data.applied.vias }
        $report.metrics['routeAppliedLines'] = $ra.result.data.applied.lines
        $report.metrics['routeAppliedVias'] = $ra.result.data.applied.vias
        if (-not $ra.ok) { $report.ok = $false }
      } else {
        $report.ok = $false
      }
    }
  }

  $pk = Invoke-RegStep -Tool 'pcb_pour' -ArgsMap @{ action = 'keepout' }
  $report.steps += [ordered]@{ tool = 'pcb_pour(keepout)'; ok = $pk.ok; elapsedMs = $pk.elapsedMs; code = $pk.result.code }
  $pp = Invoke-RegStep -Tool 'pcb_pour' -ArgsMap @{ action = 'pour' }
  $report.steps += [ordered]@{ tool = 'pcb_pour(pour)'; ok = $pp.ok; elapsedMs = $pp.elapsedMs; code = $pp.result.code }
  $stch = Invoke-RegStep -Tool 'pcb_stitch' -ArgsMap @{ rebuildPour = $false }
  $report.steps += [ordered]@{ tool = 'pcb_stitch'; ok = $stch.ok; elapsedMs = $stch.elapsedMs; code = $stch.result.code; created = $stch.result.data.counts.created }
  $prb = Invoke-RegStep -Tool 'pcb_pour' -ArgsMap @{ action = 'rebuild' }
  $report.steps += [ordered]@{ tool = 'pcb_pour(rebuild)'; ok = $prb.ok; elapsedMs = $prb.elapsedMs; code = $prb.result.code }

  $rev = Invoke-RegStep -Tool 'pcb_review' -ArgsMap @{}
  $report.steps += [ordered]@{ tool = 'pcb_review'; ok = $rev.ok; elapsedMs = $rev.elapsedMs; passed = $rev.result.data.passed; failedCategories = $rev.result.data.summary.failedCategories }
  $report.metrics['reviewPassed'] = $rev.result.data.passed
  $report.metrics['reviewErrors'] = $rev.result.data.summary.errorCount

  $drc = Invoke-RegStep -Tool 'run_drc' -ArgsMap @{ target = 'pcb'; strict = $false }
  $report.steps += [ordered]@{ tool = 'run_drc'; ok = $drc.ok; elapsedMs = $drc.elapsedMs; pass = $drc.result.data.pcb.pass; failedItems = $drc.result.data.pcb.failedItems }
  $report.metrics['drcPass'] = $drc.result.data.pcb.pass

  $eg = Invoke-RegStep -Tool 'export_gerber' -ArgsMap @{ outputDir = $exportDir }
  $eb = Invoke-RegStep -Tool 'export_bom' -ArgsMap @{ outputDir = $exportDir; source = 'pcb'; fileType = 'xlsx' }
  $ep = Invoke-RegStep -Tool 'export_pnp' -ArgsMap @{ outputDir = $exportDir; fileType = 'csv'; unit = 'mm' }
  $report.steps += [ordered]@{ tool = 'export_gerber'; ok = $eg.ok; elapsedMs = $eg.elapsedMs; exists = $eg.result.data.exists }
  $report.steps += [ordered]@{ tool = 'export_bom'; ok = $eb.ok; elapsedMs = $eb.elapsedMs; exists = $eb.result.data.exists }
  $report.steps += [ordered]@{ tool = 'export_pnp'; ok = $ep.ok; elapsedMs = $ep.elapsedMs; exists = $ep.result.data.exists }
  $report.metrics['exportsOk'] = ($eg.ok -and $eb.ok -and $ep.ok)

  if (-not ($pk.ok -and $pp.ok -and $stch.ok -and $prb.ok -and $rev.ok -and $drc.ok -and $eg.ok -and $eb.ok -and $ep.ok)) {
    $report.ok = $false
  }

  # 基线保存或对比
  if ($BaselineFile) {
    if ($SaveBaseline) {
      $bDir = Split-Path -Parent $BaselineFile
      if ($bDir -and -not (Test-Path $bDir)) { New-Item -ItemType Directory -Path $bDir -Force | Out-Null }
      [IO.File]::WriteAllText($BaselineFile, ($report | ConvertTo-Json -Depth 15), [Text.UTF8Encoding]::new($false))
      Write-Host "[reg] 黄金基线已保存：$BaselineFile" -ForegroundColor Green
    } elseif (Test-Path -LiteralPath $BaselineFile) {
      $base = Get-Content -LiteralPath $BaselineFile -Raw -Encoding UTF8 | ConvertFrom-Json
      $regressions = @()
      if ($base.metrics.solverSolved -and $report.metrics.solverSolved -lt $base.metrics.solverSolved) {
        $regressions += "solverSolved 回归：$($report.metrics.solverSolved) < 基线 $($base.metrics.solverSolved)"
      }
      if ($base.metrics.drcPass -eq $true -and $report.metrics.drcPass -ne $true) {
        $regressions += '官方 DRC 从通过退化为失败'
      }
      if ($base.metrics.reviewPassed -eq $true -and $report.metrics.reviewPassed -ne $true) {
        $regressions += 'pcb_review 从通过退化为失败'
      }
      if ($base.metrics.exportsOk -eq $true -and $report.metrics.exportsOk -ne $true) {
        $regressions += '生产三件套导出退化为失败'
      }
      $report.baselineDiff = [ordered]@{ baselineFile = $BaselineFile; baselineVersion = $base.skillVersion; regressions = $regressions; passed = ($regressions.Count -eq 0) }
      if ($regressions.Count -gt 0) { $report.ok = $false }
    }
  }
} finally {
  try { Start-Process -FilePath $exePath -ArgumentList "session close --session $sid --destroy" -Wait -WindowStyle Hidden } catch { }
  $repPath = Join-Path $stageDir 'regression-report.json'
  [IO.File]::WriteAllText($repPath, ($report | ConvertTo-Json -Depth 15), [Text.UTF8Encoding]::new($false))
  Write-Host "[reg] 回归报告：$repPath" -ForegroundColor DarkGray
  if (-not $KeepCopy -and (Test-Path -LiteralPath $copyProj)) {
    # 保留 regression-report.json，只清理临时工程副本避免占盘
    Remove-Item -LiteralPath $copyProj -Recurse -Force -ErrorAction SilentlyContinue
  }
}

Write-Output ($report | ConvertTo-Json -Depth 15)
if ($report.ok) { exit 0 } else { exit 3 }
