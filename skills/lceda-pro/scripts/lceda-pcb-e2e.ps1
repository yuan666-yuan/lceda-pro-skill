# lceda-pcb-e2e.ps1 (v3.4)
# 嘉立创 EDA 专业版资深 PCB 工程师端到端编排器（PowerShell 5.1 兼容）
# 两阶段安全闸门（v3.1）：
#   阶段一（只读体检 + 布局 dry-run + 布线前计划；默认不改器件、不画一根线）：
#     powershell -NoProfile -ExecutionPolicy Bypass -File scripts/lceda-pcb-e2e.ps1 -Project "C:/work/demo.eprj3" -Phase plan
#   阶段二（人工确认计划后：布局落盘 -> 约束落地 -> 禁布 -> AI 显式路径手工落线 -> 铺铜 -> 缝合地孔 -> 重算铜 -> 31项审板 -> 官方DRC -> 只有审板/DRC 全通过才导出三件套）：
#     powershell -NoProfile -ExecutionPolicy Bypass -File scripts/lceda-pcb-e2e.ps1 -Project "C:/work/demo.eprj3" -Phase implement -Confirmed -ExportDir "C:/work/mfg"
#   -ApplyPlaceInPlan 让阶段一应用布局（必须同时传 -Confirmed）；不再建议使用旧 -PlaceDryRun（plan 已是默认 dry-run）。
#   -ManualRoutesFile 是 AI 自己画线后给出的 routes/vias JSON 文件；implement 不会调用或生成自动布线。
param(
  [string]$Project,
  [string]$Session,
  [string]$Board,
  [ValidateSet('plan', 'implement', 'export')][string]$Phase = 'plan',
  [string]$ProfileFile,
  [string]$ExportDir,
  [string]$ReportPath,
  [string]$Exe,
  [int]$RouteTimeoutMs = 420000,
  [switch]$Confirmed,
  [switch]$SyncSchematic,
  [switch]$SkipPlace,
  [switch]$PlaceDryRun,
  [switch]$ApplyPlaceInPlan,
  [string[]]$FixedComponents = @(),
  [string]$ManualRoutesFile,
  [switch]$Incremental,
  [switch]$SkipStitch,
  [switch]$Headless,
  [switch]$KeepSession,
  [string]$BackupDir
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$runner = Join-Path $PSScriptRoot 'lceda-run.ps1'
if (-not (Test-Path -LiteralPath $runner)) { throw "找不到运行器: $runner" }
$skillRoot = Split-Path -Parent $PSScriptRoot
function Resolve-SkillPath([string]$p) {
  if (-not $p) { return $p }
  if ([IO.Path]::IsPathRooted($p)) { return $p }
  if (Test-Path -LiteralPath $p) { return (Resolve-Path -LiteralPath $p).Path }
  $cand = Join-Path $skillRoot $p
  if (Test-Path -LiteralPath $cand) { return (Resolve-Path -LiteralPath $cand).Path }
  return $p
}

# v3.4 改板前强制备份闸门：implement 落盘前自动备份工程文件到带时间戳目录；
# 备份失败（无工程路径/文件不存在/复制失败/校验大小不一致）直接中止，不改板。
function Backup-ProjectOrAbort {
  if (-not $Project) {
    $errObj = [ordered]@{ ok = $false; tool = 'lceda-pcb-e2e'; code = 'BACKUP_REQUIRED';
      message = 'implement 阶段必须传 -Project 工程文件路径以便改板前自动备份；仅传 -Session 无法备份，已中止，未修改 PCB。' }
    Write-Output ($errObj | ConvertTo-Json -Depth 6); exit 3
  }
  $projPath = Resolve-SkillPath $Project
  if (-not (Test-Path -LiteralPath $projPath -PathType Leaf)) {
    $errObj = [ordered]@{ ok = $false; tool = 'lceda-pcb-e2e'; code = 'BACKUP_FAILED';
      message = "找不到工程文件，无法备份，已中止，未修改 PCB: $projPath" }
    Write-Output ($errObj | ConvertTo-Json -Depth 6); exit 3
  }
  try {
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $baseDir = if ($BackupDir) { $BackupDir } else { Join-Path (Split-Path -Parent $projPath) 'pcb-backup' }
    $destDir = Join-Path $baseDir $stamp
    New-Item -ItemType Directory -Path $destDir -Force | Out-Null
    $dest = Join-Path $destDir (Split-Path -Leaf $projPath)
    Copy-Item -LiteralPath $projPath -Destination $dest -Force
    $srcLen = (Get-Item -LiteralPath $projPath).Length
    $dstLen = (Get-Item -LiteralPath $dest).Length
    if ($srcLen -ne $dstLen -or $dstLen -le 0) { throw "备份大小校验失败 src=$srcLen dst=$dstLen" }
    Write-Host "[e2e] 改板前备份完成: $dest" -ForegroundColor Green
    return $dest
  } catch {
    $errObj = [ordered]@{ ok = $false; tool = 'lceda-pcb-e2e'; code = 'BACKUP_FAILED';
      message = "改板前备份失败，已中止，未修改 PCB: $($_.Exception.Message)" }
    Write-Output ($errObj | ConvertTo-Json -Depth 6); exit 3
  }
}

function New-PlaceArgs([bool]$dry) {
  $a = @{ dryRun = $dry; save = (-not $dry) }
  if ($FixedComponents -and $FixedComponents.Count -gt 0) { $a['fixed'] = @($FixedComponents) }
  return $a
}

if ($Phase -eq 'implement' -and -not $Confirmed) {
  $errObj = [ordered]@{
    ok = $false; tool = 'lceda-pcb-e2e'; code = 'NEED_CONFIRMATION';
    message = '阶段二（implement）会修改 PCB 走线/铺铜/过孔；请先运行 -Phase plan 审阅计划并向用户确认，再加 -Confirmed 执行。'
  }
  Write-Output ($errObj | ConvertTo-Json -Depth 6)
  exit 3
}
$backupPath = $null
if ($Phase -eq 'implement') { $backupPath = Backup-ProjectOrAbort }
if ($Phase -eq 'plan' -and $ApplyPlaceInPlan -and -not $Confirmed) {
  $errObj = [ordered]@{
    ok = $false; tool = 'lceda-pcb-e2e'; code = 'NEED_CONFIRMATION';
    message = '-Phase plan -ApplyPlaceInPlan 会修改 PCB 布局；请确认后同时加 -Confirmed。默认的 plan 只做布局 dry-run，不改 PCB。'
  }
  Write-Output ($errObj | ConvertTo-Json -Depth 6)
  exit 3
}
if ($PlaceDryRun) { Write-Host '[e2e] -PlaceDryRun 已多余：plan 阶段默认只做布局 dry-run（不再写入 PCB）。' -ForegroundColor Yellow }

function Invoke-Step {
  param(
    [string]$Tool,
    [hashtable]$ArgsMap = @{},
    [string]$Sid,
    [string]$Prof,
    [int]$TimeoutMs = 180000
  )
  if ($Board -and -not $ArgsMap.ContainsKey('board')) { $ArgsMap['board'] = $Board }
  $json = if ($ArgsMap.Count -gt 0) { $ArgsMap | ConvertTo-Json -Depth 15 -Compress } else { '{}' }
  $params = @{
    Tool = $Tool; ArgsJson = $json; TimeoutMs = $TimeoutMs; KeepSession = $true
  }
  if ($Sid) { $params['Session'] = $Sid } elseif ($Project) { $params['Project'] = $Project }
  if ($Prof) { $params['ProfileFile'] = $Prof }
  if ($Exe) { $params['Exe'] = $Exe }
  if ($Headless) { $params['Headless'] = $true }
  Write-Host "[e2e] >>> $Tool" -ForegroundColor Cyan
  $raw = & $runner @params
  $ec = $LASTEXITCODE
  $txt = ($raw | Out-String).Trim()
  $obj = $null
  try { $obj = $txt | ConvertFrom-Json } catch { $obj = [pscustomobject]@{ ok = $false; code = 'BAD_JSON'; raw = $txt } }
  return [pscustomobject]@{ Tool = $Tool; ExitCode = $ec; Result = $obj }
}

$sessionId = $Session
$createdHere = $false
$summary = [ordered]@{
  phase = $Phase; project = $Project; profileUsed = $null; copperLayers = $null;
  steps = @(); ok = $true; failedStep = $null;
  reviewPassed = $null; drcPassed = $null; exportBlocked = $false;
  manualRoutingRequired = $false; manualRoutesFile = $null; backupPath = $backupPath
}

# 若未传入 Session，使用 lceda-pro open 建立单会话供全流程复用
if (-not $sessionId) {
  $exePath = if ($Exe) { $Exe } elseif ($env:LCEDA_PRO_EXE -and (Test-Path $env:LCEDA_PRO_EXE)) { $env:LCEDA_PRO_EXE } else { (Get-Command 'lceda-pro' -ErrorAction SilentlyContinue).Source }
  if (-not $exePath) {
    foreach ($p in @('D:\lceda-pro\lceda-pro.exe', 'C:\Program Files\lceda-pro\lceda-pro.exe')) { if (Test-Path $p) { $exePath = $p; break } }
  }
  if (-not $exePath) { throw '找不到 lceda-pro.exe，请安装客户端或传 -Exe' }
  $openArgs = 'open --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --disable-background-timer-throttling'
  if ($Project) { $openArgs = 'open --path "' + ($Project -replace '\\', '/') + '" --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --disable-background-timer-throttling' }
  if ($Headless) { $openArgs += ' --headless' }
  $outF = Join-Path $env:TEMP ('e2e_open_' + [guid]::NewGuid().ToString('N').Substring(0, 8) + '.json')
  $p = Start-Process -FilePath $exePath -ArgumentList $openArgs -RedirectStandardOutput $outF -PassThru -WindowStyle Hidden
  $deadline = (Get-Date).AddSeconds(90)
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 800
    if ((Test-Path $outF) -and (Get-Item $outF).Length -gt 0) { Start-Sleep -Milliseconds 600; break }
    if ($p.HasExited) { break }
  }
  $openRaw = if (Test-Path $outF) { (Get-Content -LiteralPath $outF -Raw -Encoding UTF8).Trim() } else { '' }
  Remove-Item $outF -ErrorAction SilentlyContinue
  try { $oj = $openRaw | ConvertFrom-Json; if ($oj.ok -and $oj.value.sessionId) { $sessionId = $oj.value.sessionId; $createdHere = $true } } catch { }
  if (-not $sessionId) { throw "打开工程会话失败: $openRaw" }
  Write-Host "[e2e] 已建立复用会话: $sessionId" -ForegroundColor DarkGray
}

try {
  # 0) 可选同步原理图
  if ($SyncSchematic) {
    $st = Invoke-Step -Tool 'sync_to_pcb' -ArgsMap @{ force = $true } -Sid $sessionId
    $summary.steps += [ordered]@{ tool = $st.Tool; exitCode = $st.ExitCode; ok = ($st.ExitCode -eq 0); message = $st.Result.message }
    if ($st.ExitCode -ne 0) { $summary.ok = $false; $summary.failedStep = 'sync_to_pcb'; throw 'sync_to_pcb 失败' }
  }

  # 1) 只读快照 -> 自动探测实际铜层数并选择 2/4 层调教档
  $insp = Invoke-Step -Tool 'pcb_inspect' -ArgsMap @{ includePins = $false; includeComponents = $false } -Sid $sessionId
  $summary.steps += [ordered]@{ tool = 'pcb_inspect'; exitCode = $insp.ExitCode; ok = ($insp.ExitCode -eq 0); message = $insp.Result.message; boardSpec = $insp.Result.data.boardSpec }
  if ($insp.ExitCode -ne 0) { $summary.ok = $false; $summary.failedStep = 'pcb_inspect'; throw 'pcb_inspect 失败' }

  $copperLayers = $insp.Result.data.boardSpec.copperLayerCount
  $summary.copperLayers = $copperLayers
  $resolvedProfile = Resolve-SkillPath $ProfileFile
  if (-not $resolvedProfile) {
    if ($copperLayers -eq 2) { $resolvedProfile = Join-Path $skillRoot 'rules/design-profile.json' }
    elseif ($copperLayers -eq 4) { $resolvedProfile = Join-Path $skillRoot 'rules/design-profile-4layer.json' }
    else {
      $summary.ok = $false
      $summary.failedStep = 'profile-selection'
      throw "当前 PCB 为 $copperLayers 层铜：内置只提供 2/4 层默认档。请用 -ProfileFile 指定与叠层匹配的 profile，避免把 4 层 GND/PWR 叠层假设套到其他层数。"
    }
  }
  $summary.profileUsed = $resolvedProfile
  Write-Host "[e2e] 探测到 $copperLayers 层铜，选用调教档: $resolvedProfile" -ForegroundColor Green

  if ($Phase -eq 'plan') {
    if (-not $SkipPlace -and -not $Incremental) {
      $applyNow = [bool]$ApplyPlaceInPlan
      $plArgs = New-PlaceArgs (-not $applyNow)
      $st = Invoke-Step -Tool 'pcb_place' -ArgsMap $plArgs -Sid $sessionId -Prof $resolvedProfile
      $summary.steps += [ordered]@{ tool = 'pcb_place'; exitCode = $st.ExitCode; ok = ($st.ExitCode -eq 0); message = $st.Result.message; dryRun = (-not $applyNow); hpwl = $st.Result.data.hpwl; overlap = $st.Result.data.overlap; legalize = $st.Result.data.legalize; ratlines = $st.Result.data.ratlines }
      if ($st.ExitCode -ne 0) { $summary.ok = $false; if (-not $summary.failedStep) { $summary.failedStep = 'pcb_place' } }
    }
    $rp = Invoke-Step -Tool 'pcb_route_plan' -ArgsMap @{} -Sid $sessionId -Prof $resolvedProfile
    $summary.steps += [ordered]@{ tool = 'pcb_route_plan'; exitCode = $rp.ExitCode; ok = ($rp.ExitCode -eq 0); message = $rp.Result.message; summary = $rp.Result.data.summary; questions = $rp.Result.data.questions }
    if ($rp.ExitCode -ne 0) { $summary.ok = $false; $summary.failedStep = 'pcb_route_plan' }
  }
  elseif ($Phase -eq 'implement') {
    if (-not $SkipPlace -and -not $Incremental) {
      $st = Invoke-Step -Tool 'pcb_place' -ArgsMap (New-PlaceArgs $false) -Sid $sessionId -Prof $resolvedProfile
      $summary.steps += [ordered]@{ tool = 'pcb_place'; exitCode = $st.ExitCode; ok = ($st.ExitCode -eq 0); message = $st.Result.message; dryRun = $false; hpwl = $st.Result.data.hpwl; overlap = $st.Result.data.overlap; legalize = $st.Result.data.legalize; ratlines = $st.Result.data.ratlines }
      if ($st.ExitCode -ne 0) { $summary.ok = $false; $summary.failedStep = 'pcb_place'; throw '布局落盘失败或未通过合法化，停止布线。可先看布局结果，再用 -SkipPlace/-Incremental 跳过布局。' }
    }
    # 用户硬规则：不调用自动布线。implement 只落 AI 显式给出的 routes/vias（-ManualRoutesFile）；
    # 没有提供时停在禁布之后，由 AI 自己读 routeContext 画线，普通信号网候选可由本 skill 自研求解器 pcb_route_solve 离线生成（非嘉立创官方自动布线），仍以 routes/vias 文件形式传入并人工确认。
    $manualRouteArgs = $null
    if ($ManualRoutesFile) {
      $routeFile = Resolve-SkillPath $ManualRoutesFile
      if (-not (Test-Path -LiteralPath $routeFile)) {
        $summary.ok = $false; $summary.failedStep = 'manual-routes-file'
        throw "找不到 ManualRoutesFile: $routeFile"
      }
      $rawRoutes = Get-Content -LiteralPath $routeFile -Raw -Encoding UTF8
      $routeObj = $null
      try { $routeObj = $rawRoutes | ConvertFrom-Json } catch {
        $summary.ok = $false; $summary.failedStep = 'manual-routes-file'
        throw "ManualRoutesFile 不是合法 JSON: $($_.Exception.Message)"
      }
      $manualRouteArgs = @{ confirmed = $true; dryRun = $false; save = $true }
      if ($routeObj -is [System.Array]) {
        $manualRouteArgs['routes'] = $routeObj
      } elseif ($routeObj) {
        foreach ($p in $routeObj.PSObject.Properties) { $manualRouteArgs[$p.Name] = $p.Value }
      }
      if (-not ($manualRouteArgs.ContainsKey('routes') -or $manualRouteArgs.ContainsKey('vias'))) {
        $summary.ok = $false; $summary.failedStep = 'manual-routes-file'
        throw 'ManualRoutesFile 必须包含 routes 或 vias（AI 显式画出的路径/过孔）；pcb_route 不会自动生成走线。'
      }
      $manualRouteArgs['confirmed'] = $true
      $manualRouteArgs['dryRun'] = $false
      $manualRouteArgs['save'] = $true
      $summary.manualRoutesFile = $routeFile
    }
    $flow = @(
      @{ Tool = 'pcb_rules';    Args = @{}; Timeout = 120000; Fatal = $false },
      @{ Tool = 'pcb_diffpair'; Args = @{}; Timeout = 120000; Fatal = $false },
      @{ Tool = 'pcb_pour';     Args = @{ action = 'keepout' }; Timeout = 180000; Fatal = $true }
    )
    if ($null -ne $manualRouteArgs) {
      $flow += @{ Tool = 'pcb_route';   Args = $manualRouteArgs; Timeout = $RouteTimeoutMs; Fatal = $true }
      $flow += @{ Tool = 'pcb_pour';    Args = @{ action = 'pour' }; Timeout = 180000; Fatal = $true }
      if (-not $SkipStitch) {
        $flow += @{ Tool = 'pcb_stitch'; Args = @{ rebuildPour = $false }; Timeout = 180000; Fatal = $false }
        $flow += @{ Tool = 'pcb_pour';   Args = @{ action = 'rebuild' }; Timeout = 180000; Fatal = $false }
      }
      $flow += @{ Tool = 'pcb_review'; Args = @{}; Timeout = 180000; Fatal = $false }
      $flow += @{ Tool = 'run_drc';    Args = @{ target = 'pcb'; strict = $false }; Timeout = 180000; Fatal = $false }
    } else {
      $summary.manualRoutingRequired = $true
      $summary.ok = $false
      $summary.failedStep = 'manual-routing'
      Write-Host '[e2e] 未提供 -ManualRoutesFile：已停在手工布线前。AI 需读取 routeContext，自己画 45° 路径并以 routes/vias 传给 pcb_route；不会自动布线。' -ForegroundColor Yellow
    }

    foreach ($item in $flow) {
      $st = Invoke-Step -Tool $item.Tool -ArgsMap $item.Args -Sid $sessionId -Prof $resolvedProfile -TimeoutMs $item.Timeout
      $stepResult = [ordered]@{ tool = $item.Tool; exitCode = $st.ExitCode; ok = ($st.ExitCode -eq 0); message = $st.Result.message }
      $gateFailed = $false
      if ($item.Tool -eq 'pcb_review') {
        $passed = $null
        if ($st.Result -and $st.Result.data) { $passed = $st.Result.data.passed }
        $summary.reviewPassed = $passed
        $stepResult['passed'] = $passed
        if ($st.Result -and $st.Result.data -and $st.Result.data.summary) { $stepResult['reviewSummary'] = $st.Result.data.summary }
        if ($st.ExitCode -ne 0 -or $passed -ne $true) { $gateFailed = $true }
      }
      if ($item.Tool -eq 'run_drc') {
        $passed = $null
        if ($st.Result -and $st.Result.data -and $st.Result.data.pcb) { $passed = $st.Result.data.pcb.pass }
        $summary.drcPassed = $passed
        $stepResult['passed'] = $passed
        if ($st.Result -and $st.Result.data -and $st.Result.data.pcb) {
          $stepResult['drc'] = [ordered]@{ state = $st.Result.data.pcb.state; total = $st.Result.data.pcb.total; complete = $st.Result.data.pcb.complete; failedItems = $st.Result.data.pcb.failedItems }
        }
        if ($st.ExitCode -ne 0 -or $passed -ne $true) { $gateFailed = $true }
      }
      if ($gateFailed) {
        $summary.ok = $false
        if (-not $summary.failedStep) { $summary.failedStep = $item.Tool }
        $stepResult['gate'] = 'failed'
      }
      $summary.steps += $stepResult
      if ($st.ExitCode -ne 0 -and $item.Fatal) { $summary.ok = $false; $summary.failedStep = $item.Tool; break }
    }
  }

  if ($Phase -eq 'implement' -and -not $summary.ok -and $ExportDir) { $summary.exportBlocked = $true }
  if (($Phase -eq 'export' -or ($Phase -eq 'implement' -and $summary.ok)) -and $ExportDir) {
    foreach ($exp in @(
      @{ Tool = 'export_gerber'; Args = @{ outputDir = $ExportDir } },
      @{ Tool = 'export_bom';    Args = @{ outputDir = $ExportDir; source = 'pcb'; fileType = 'xlsx' } },
      @{ Tool = 'export_pnp';    Args = @{ outputDir = $ExportDir; fileType = 'csv'; unit = 'mm' } }
    )) {
      $st = Invoke-Step -Tool $exp.Tool -ArgsMap $exp.Args -Sid $sessionId
      $summary.steps += [ordered]@{ tool = $exp.Tool; exitCode = $st.ExitCode; ok = ($st.ExitCode -eq 0); savedPath = $st.Result.data.savedPath; message = $st.Result.message }
      if ($st.ExitCode -ne 0) { $summary.ok = $false; if (-not $summary.failedStep) { $summary.failedStep = $exp.Tool } }
    }
  }
} finally {
  if ($createdHere -and -not $KeepSession -and $sessionId) {
    try {
      $exePath = if ($Exe) { $Exe } elseif ($env:LCEDA_PRO_EXE -and (Test-Path $env:LCEDA_PRO_EXE)) { $env:LCEDA_PRO_EXE } else { (Get-Command 'lceda-pro' -ErrorAction SilentlyContinue).Source }
      if ($exePath) { Start-Process -FilePath $exePath -ArgumentList "session close --session $sessionId --destroy" -Wait -WindowStyle Hidden }
    } catch { }
  }
}

$outJson = $summary | ConvertTo-Json -Depth 15
if ($ReportPath) { [IO.File]::WriteAllText($ReportPath, $outJson, [Text.UTF8Encoding]::new($false)) }
Write-Output $outJson
if ($summary.ok) { exit 0 } else { exit 3 }
