# lceda-run.ps1
# 嘉立创 EDA 专业版官方 CLI 运行器：只调用 lceda-pro 的 open / invoke / session 命令。
# 用法：
#   pwsh -File lceda-run.ps1 -Tool add_component -ArgsJson '{"designator":"R1","library":"C25744","value":"10k"}'
#   pwsh -File lceda-run.ps1 -Tool run_drc -Project "C:/work/demo.eprj3" -KeepSession
# 画布类工具（sync_to_pcb/run_drc/export_gerber/pcb_*）建议保持默认「可见窗口」；
# 纯 Source API 工具（create_project/add_component/wire_schematic/sch_from_spec）可加 -Headless 提速。
# 调教档（profile）：
#   pcb_place/pcb_route_plan/pcb_rules/pcb_diffpair/pcb_route/pcb_pour/pcb_stitch/pcb_review/sch_from_spec 支持 args.profile；
#   本运行器默认把 rules/design-profile.json 深合并进 args.profile（仅对支持 profile 的工具生效）；
#   -ProfileFile 可换成 rules/design-profile-4layer.json 或自己的档；-NoProfile 关闭默认注入；
#   ArgsJson 里已有的 profile 会覆盖文件里的同名叶子节点。
# 退出码：0 成功；2 CLI 层失败；3 业务层失败。
param(
  [Parameter(Mandatory = $true)][string]$Tool,
  [string]$ArgsJson = '{}',
  [string]$ArgsFile,
  [string]$Session,
  [string]$Project,
  [string]$Exe,
  [int]$TimeoutMs = 180000,
  [string]$ProfileFile,
  [string]$OutFile,
  [switch]$Summary,
  [switch]$Headless,
  [switch]$KeepSession,
  [switch]$AutoSession,
  [switch]$NoProfile,
  [switch]$Raw
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Resolve-LcedaExe {
  if ($Exe) { return $Exe }
  if ($env:LCEDA_PRO_EXE -and (Test-Path $env:LCEDA_PRO_EXE)) { return $env:LCEDA_PRO_EXE }
  foreach ($name in @('lceda-pro', 'easyeda-pro')) {
    $c = Get-Command $name -ErrorAction SilentlyContinue
    if ($c) { return $c.Source }
  }
  foreach ($p in @('D:\lceda-pro\lceda-pro.exe', 'C:\Program Files\lceda-pro\lceda-pro.exe')) {
    if (Test-Path $p) { return $p }
  }
  throw '找不到 lceda-pro.exe：请安装嘉立创EDA专业版，或用 -Exe 指定路径'
}

$script:LcedaExe = Resolve-LcedaExe
$script:CreatedSession = $false

# Windows 命令行参数转义：把任意字符串变成单个 argv。
# lceda-pro invoke 的 --args 是一个 JSON 字符串；如果只把内部引号写成 \"，
# 值里的空格仍会被 Windows 当成参数分隔符（profile 的 description 就带空格）。
function ConvertTo-WinArg {
  param([string]$Value)
  if ($null -eq $Value) { return '""' }
  if ($Value -notmatch '[\s"]') { return $Value }
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append('"')
  $bs = 0
  foreach ($ch in $Value.ToCharArray()) {
    if ($ch -eq '\') { $bs++; continue }
    if ($ch -eq '"') {
      if ($bs -gt 0) { [void]$sb.Append('\' * ($bs * 2)); $bs = 0 }
      [void]$sb.Append('\"')
    } else {
      if ($bs -gt 0) { [void]$sb.Append('\' * $bs); $bs = 0 }
      [void]$sb.Append($ch)
    }
  }
  if ($bs -gt 0) { [void]$sb.Append('\' * ($bs * 2)) }
  [void]$sb.Append('"')
  return $sb.ToString()
}

# 深合并 JSON 对象：数组整体替换；只有「两边都是对象」才递归。
function Merge-JsonObject {
  param($Base, $Over)
  if ($null -eq $Over) { return $Base }
  if ($null -eq $Base) { return $Over }
  if (($Base -is [System.Management.Automation.PSCustomObject]) -and ($Over -is [System.Management.Automation.PSCustomObject])) {
    $out = [ordered]@{}
    foreach ($p in $Base.PSObject.Properties) { $out[$p.Name] = $p.Value }
    foreach ($p in $Over.PSObject.Properties) {
      if ($out.Contains($p.Name) -and ($out[$p.Name] -is [System.Management.Automation.PSCustomObject]) -and ($p.Value -is [System.Management.Automation.PSCustomObject])) {
        $out[$p.Name] = Merge-JsonObject -Base $out[$p.Name] -Over $p.Value
      } else {
        $out[$p.Name] = $p.Value
      }
    }
    return [pscustomobject]$out
  }
  return $Over
}

function Read-TextShared {
  param([string]$Path)
  for ($i = 0; $i -lt 30; $i++) {
    try {
      $fs = [IO.File]::Open($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
      $sr = New-Object IO.StreamReader($fs, [Text.Encoding]::UTF8)
      $text = $sr.ReadToEnd()
      $sr.Close(); $fs.Close()
      return $text
    } catch {
      Start-Sleep -Milliseconds 300
    }
  }
  return ''
}
function Read-TextAttempt {
  param([string]$Path)
  try {
    $fs = [IO.File]::Open($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
    $sr = New-Object IO.StreamReader($fs, [Text.Encoding]::UTF8)
    $text = $sr.ReadToEnd()
    $sr.Close(); $fs.Close()
    return $text
  } catch {
    return $null
  }
}

function Invoke-LcedaCli {
  param([string]$CommandLine, [int]$WaitSeconds)
  if ($env:LCEDA_DEBUG) { Write-Host "[lceda:debug] $CommandLine" -ForegroundColor DarkYellow }
  $id = [guid]::NewGuid().ToString('N').Substring(0, 10)
  $outFile = Join-Path $env:TEMP "lceda_$id.out.json"
  $errFile = Join-Path $env:TEMP "lceda_$id.err.txt"
  Remove-Item $outFile, $errFile -ErrorAction SilentlyContinue
  $proc = Start-Process -FilePath $script:LcedaExe -ArgumentList $CommandLine `
    -RedirectStandardOutput $outFile -RedirectStandardError $errFile -PassThru -WindowStyle Hidden
  $deadline = (Get-Date).AddSeconds($WaitSeconds)
  $exitSeenAt = $null
  $validRaw = $null
  $poll = 0
  while ((Get-Date) -lt $deadline) {
    $poll++
    Start-Sleep -Milliseconds $(if ($poll -le 20) { 80 } elseif ($poll -le 60) { 150 } else { 250 })
    # 文件“非空”不等于输出完成：CLI 可能先写 BOM/部分 JSON，脚本结果稍后才到。
    # 只有读到能成功解析的 JSON 才算完成；否则继续等到进程退出宽限期或总 deadline。
    $cand = Read-TextAttempt $outFile
    if ($cand -and $cand.Trim().Length -gt 0) {
      try { $null = $cand | ConvertFrom-Json -ErrorAction Stop; $validRaw = $cand; break } catch { }
    }
    if ($proc.HasExited) {
      if ($null -eq $exitSeenAt) { $exitSeenAt = Get-Date }
      elseif (((Get-Date) - $exitSeenAt).TotalSeconds -ge 30) { break }
    }
  }
  # 进程可能还持有句柄，共享读 + 重试
  $raw = if ($null -ne $validRaw) { $validRaw.Trim() } else { '' }
  if (-not $raw) {
    if (Test-Path $outFile) { $raw = (Read-TextShared -Path $outFile).Trim() }
  }
  $stderr = ''
  if (Test-Path $errFile) { $stderr = (Read-TextShared -Path $errFile).Trim() }
  if ($env:LCEDA_DEBUG) {
    $exitInfo = if ($proc.HasExited) { [string]$proc.ExitCode } else { 'running' }
    Write-Host "[lceda:debug] exit=$exitInfo rawLen=$($raw.Length) stderrLen=$($stderr.Length)" -ForegroundColor DarkYellow
    if ($stderr) { Write-Host "[lceda:debug] stderr=$stderr" -ForegroundColor DarkYellow }
  }
  return [pscustomobject]@{ Raw = $raw; Stderr = $stderr; ExitCode = $(if ($proc.HasExited) { $proc.ExitCode } else { $null }) }
}

function Get-SessionIdFromOpen([string]$raw) {
  try { $j = $raw | ConvertFrom-Json; if ($j.ok -and $j.value.sessionId) { return $j.value.sessionId } } catch { }
  return $null
}

function Find-RecentCliSession([string]$pathLike) {
  $r = Invoke-LcedaCli -CommandLine 'session list' -WaitSeconds 45
  if (-not $r.Raw) { return $null }
  try { $j = $r.Raw | ConvertFrom-Json } catch { return $null }
  $list = @($j.value) | Where-Object { $_ -and $_.status -eq 'alive' -and $_.origin -eq 'cli' -and $_.headless -eq $true }
  if ($pathLike) {
    $norm = ($pathLike -replace '\\', '/')
    $hit = $list | Where-Object { $_.path -and (($_.path -replace '\\', '/') -eq $norm) } | Select-Object -Last 1
    if ($hit) { return $hit.sessionId }
  }
  $last = $list | Select-Object -Last 1
  if ($last) { return $last.sessionId }
  return $null
}

function Find-AliveAnySession([string]$pathLike) {
  $r = Invoke-LcedaCli -CommandLine 'session list' -WaitSeconds 30
  if (-not $r.Raw) { return $null }
  try { $j = $r.Raw | ConvertFrom-Json } catch { return $null }
  $list = @($j.value) | Where-Object { $_ -and $_.status -eq 'alive' }
  if (-not $list) { return $null }
  if ($pathLike) {
    $norm = ($pathLike -replace '\\', '/')
    $hit = $list | Where-Object { $_.path -and (($_.path -replace '\\', '/') -eq $norm) } | Select-Object -Last 1
    if ($hit) { return $hit }
  }
  $withProj = $list | Where-Object { $_.path -or $_.origin -eq 'user' -or $_.headless -ne $true } | Select-Object -Last 1
  if ($withProj) { return $withProj }
  return ($list | Select-Object -Last 1)
}

# ---- 1) 会话 ----
$sessionId = $Session
if (-not $sessionId -and ($AutoSession -or (-not $Project -and -not $Headless))) {
  $existingSess = Find-AliveAnySession $Project
  if ($existingSess -and $existingSess.sessionId) {
    if ($AutoSession) {
      $sessionId = $existingSess.sessionId
      Write-Host "[lceda] -AutoSession 已自动复用活动会话 $sessionId" -ForegroundColor DarkGray
    } elseif (-not $Project) {
      Write-Host "[lceda] 提示：检测到已有活动会话 $($existingSess.sessionId)（建议传 -Session $($existingSess.sessionId) -KeepSession 或加 -AutoSession 复用，避免多开空白窗口）" -ForegroundColor Yellow
    }
  }
}
if (-not $sessionId) {
  # 背景节流会让画布不渲染（黑画布/无订阅），显式关闭
  $openCmd = 'open --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --disable-background-timer-throttling'
  if ($Headless) { $openCmd += ' --headless' }
  if ($Project) { $openCmd = 'open --path "' + ($Project -replace '\\', '/') + '" --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --disable-background-timer-throttling' + $(if ($Headless) { ' --headless' } else { '' }) }
  Write-Host "[lceda] $openCmd" -ForegroundColor DarkGray
  $r = Invoke-LcedaCli -CommandLine $openCmd -WaitSeconds 120
  $sessionId = Get-SessionIdFromOpen $r.Raw
  if (-not $sessionId) {
    # open --path 在部分环境（在线模式/大工程）不会及时回包，但会话可能已建立：回退到 session list
    $sessionId = Find-RecentCliSession $Project
    if ($sessionId) { Write-Host "[lceda] open 未回包，已从 session list 复用会话 $sessionId" -ForegroundColor Yellow }
  }
  if (-not $sessionId) {
    $msg = if ($r.Raw) { $r.Raw } elseif ($r.Stderr) { $r.Stderr } else { 'open 未返回 sessionId（客户端未运行、桥接未就绪，或工程被其他窗口占用）' }
    Write-Output (@{ ok = $false; error = @{ code = 'OPEN_FAILED'; message = $msg } } | ConvertTo-Json -Depth 8 -Compress)
    exit 2
  }
  $script:CreatedSession = $true
  # 新建会话后先 echo 预热命令空间，再等工程数据真正加载完成（open --path 返回时工程可能还没读完）
  $warmDeadline = (Get-Date).AddSeconds(40)
  while ((Get-Date) -lt $warmDeadline) {
    $warm = Invoke-LcedaCli -CommandLine ('invoke --session ' + $sessionId + ' --code "return {ok:true,warmup:1}" --timeout 15000') -WaitSeconds 25
    if ($warm.Raw -and ($warm.Raw -match '"ok":true')) { break }
    Start-Sleep -Milliseconds 400
  }
  if ($Project) {
    $projDeadline = (Get-Date).AddSeconds(90)
    $probeCmd = 'invoke --session ' + $sessionId + ' --code "const p=await eda.dmt_Project.getCurrentProjectInfo(); const b=p?await eda.dmt_Board.getAllBoardsInfo():null; return {ok:true,ready:!!(p&&Array.isArray(b)&&b.length)};" --timeout 20000'
    while ((Get-Date) -lt $projDeadline) {
      $probe = Invoke-LcedaCli -CommandLine $probeCmd -WaitSeconds 30
      if ($probe.Raw -and ($probe.Raw -match '"ready":true')) { break }
      Start-Sleep -Milliseconds 600
    }
  }
}
Write-Host "[lceda] session = $sessionId" -ForegroundColor DarkGray

# ---- 2) invoke ----
$scriptPath = Join-Path $PSScriptRoot ("js\" + $Tool + ".js")
if (-not (Test-Path $scriptPath)) {
  Write-Output (@{ ok = $false; error = @{ code = 'UNKNOWN_TOOL'; message = "找不到工具脚本: $scriptPath（可用: create_project/add_component/wire_schematic/sch_probe_parts/sch_from_spec/sync_to_pcb/run_drc/export_gerber/export_bom/export_pnp/export_netlist/export_step/export_pdf/export_project/export_board_image/pcb_inspect/pcb_board_setup/pcb_place/pcb_route_plan/pcb_route_solve/pcb_river_route/pcb_rules/pcb_diffpair/pcb_route/pcb_fanout/pcb_teardrop/pcb_tidy_silk/pcb_pour/pcb_stitch/pcb_review/pcb_reload_check/pcb_calc/highspeed_check/inspect_to_inventory）" } } | ConvertTo-Json -Depth 6 -Compress)
  exit 2
}
$argsJson = $ArgsJson
if ($ArgsFile) {
  if (-not (Test-Path -LiteralPath $ArgsFile)) {
    Write-Output (@{ ok = $false; error = @{ code = 'ARGS_FILE_NOT_FOUND'; message = "找不到参数文件: $ArgsFile" } } | ConvertTo-Json -Depth 6 -Compress)
    exit 2
  }
  $argsJson = [IO.File]::ReadAllText((Resolve-Path -LiteralPath $ArgsFile).Path, [Text.Encoding]::UTF8)
}
if ([string]::IsNullOrWhiteSpace($argsJson)) { $argsJson = '{}' }

# ---- 2.1) 调教档注入 ----------------------------------------------------
# 支持 args.profile 的工具；其它工具不自动注入（显式 -ProfileFile 仍会注入）。
$profileTools = @('sch_from_spec', 'pcb_place', 'pcb_route_plan', 'pcb_rules', 'pcb_diffpair', 'pcb_route', 'pcb_fanout', 'pcb_teardrop', 'pcb_tidy_silk', 'pcb_pour', 'pcb_stitch', 'pcb_review')
try {
  $argsObj = $argsJson | ConvertFrom-Json
  if ($argsObj -isnot [System.Management.Automation.PSCustomObject]) { throw '顶层必须是 JSON 对象' }
} catch {
  Write-Output (@{ ok = $false; error = @{ code = 'INVALID_ARGS'; message = 'ArgsJson 不是合法的 JSON 对象: ' + $_.Exception.Message } } | ConvertTo-Json -Depth 6 -Compress)
  exit 2
}

$profilePath = $null
if ($ProfileFile) {
  if (Test-Path -LiteralPath $ProfileFile) {
    $profilePath = (Resolve-Path -LiteralPath $ProfileFile).Path
  } elseif (Test-Path -LiteralPath (Join-Path $PSScriptRoot ('..\' + $ProfileFile))) {
    $profilePath = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot ('..\' + $ProfileFile))).Path
  }
  if (-not $profilePath) {
    Write-Output (@{ ok = $false; error = @{ code = 'PROFILE_NOT_FOUND'; message = '找不到调教档文件: ' + $ProfileFile } } | ConvertTo-Json -Depth 6 -Compress)
    exit 2
  }
} elseif (-not $NoProfile -and ($profileTools -contains $Tool)) {
  $defaultProfile = Join-Path $PSScriptRoot '..\rules\design-profile.json'
  if (Test-Path -LiteralPath $defaultProfile) {
    $profilePath = (Resolve-Path -LiteralPath $defaultProfile).Path
  } else {
    Write-Host "[lceda] 未找到默认调教档 $defaultProfile，将使用脚本内置默认值" -ForegroundColor Yellow
  }
}

if ($profilePath) {
  try {
    $profileObj = Get-Content -LiteralPath $profilePath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($profileObj -isnot [System.Management.Automation.PSCustomObject]) { throw '顶层必须是 JSON 对象' }
  } catch {
    Write-Output (@{ ok = $false; error = @{ code = 'PROFILE_INVALID'; message = '调教档不是合法的 JSON 对象: ' + $profilePath + ' / ' + $_.Exception.Message } } | ConvertTo-Json -Depth 6 -Compress)
    exit 2
  }
  $inlineProfile = $null
  if ($argsObj.PSObject.Properties.Name -contains 'profile') { $inlineProfile = $argsObj.profile }
  $mergedProfile = if ($null -ne $inlineProfile) { Merge-JsonObject -Base $profileObj -Over $inlineProfile } else { $profileObj }
  if ($argsObj.PSObject.Properties.Name -contains 'profile') {
    $argsObj.profile = $mergedProfile
  } else {
    $argsObj | Add-Member -NotePropertyName 'profile' -NotePropertyValue $mergedProfile
  }
  $argsJson = $argsObj | ConvertTo-Json -Depth 30 -Compress
  Write-Host "[lceda] profile = $profilePath" -ForegroundColor DarkGray
}

# Windows 命令行参数转义 + 32KB 上限保护 + 共享 lib 模块注入：
# 1) 按脚本引用注入 scripts/lib/pad_geometry.js / route_drc.js / gnd_island.js / evidence_status.js / mutation_outcome.js，保持单源实现；
# 1) 按脚本引用注入 scripts/lib/pad_geometry.js / route_drc.js / gnd_island.js / evidence_status.js / review_checks_v58.js / sch_multipage.js / sch_contract.js / sch_geometry_check.js，保持单源实现；
# 2) 当序列化参数超过 10000 字符时，同时将参数内嵌到临时 --code-file 包装脚本中执行，规避 Windows CreateProcess 32KB 上限与 $ 转义问题。
$wrapperPath = $null
$invokeScriptPath = $scriptPath
$invokeArgsPart = ' --args ' + (ConvertTo-WinArg $argsJson)
$padGeomLibPath = Join-Path $PSScriptRoot 'lib\pad_geometry.js'
$routeDrcLibPath = Join-Path $PSScriptRoot 'lib\route_drc.js'
$gndIslandLibPath = Join-Path $PSScriptRoot 'lib\gnd_island.js'
$evidenceStatusLibPath = Join-Path $PSScriptRoot 'lib\evidence_status.js'
$mutationOutcomeLibPath = Join-Path $PSScriptRoot 'lib\mutation_outcome.js'
$ReviewChecksV58LibPath = Join-Path $PSScriptRoot 'lib\review_checks_v58.js'
$SchMultipageLibPath = Join-Path $PSScriptRoot 'lib\sch_multipage.js'
$SchContractLibPath = Join-Path $PSScriptRoot 'lib\sch_contract.js'
$SchGeometryCheckLibPath = Join-Path $PSScriptRoot 'lib\sch_geometry_check.js'
$CommandGroupGuardLibPath = Join-Path $PSScriptRoot 'lib\command_group_guard.js'
$origBody = [IO.File]::ReadAllText($scriptPath, [Text.Encoding]::UTF8)
$needsPadGeom = ($origBody -match 'pad_geometry\.js') -and (Test-Path -LiteralPath $padGeomLibPath)
$needsRouteDrc = ($origBody -match 'route_drc\.js') -and (Test-Path -LiteralPath $routeDrcLibPath)
$needsGndIsland = ($origBody -match 'gnd_island\.js') -and (Test-Path -LiteralPath $gndIslandLibPath)
$needsEvidenceStatus = ($origBody -match 'evidence_status\.js') -and (Test-Path -LiteralPath $evidenceStatusLibPath)
$needsMutationOutcome = ($origBody -match 'mutation_outcome\.js') -and (Test-Path -LiteralPath $mutationOutcomeLibPath)
$needsReviewChecksV58 = ($origBody -match 'review_checks_v58\.js') -and (Test-Path -LiteralPath $ReviewChecksV58LibPath)
$needsSchMultipage = ($origBody -match 'sch_multipage\.js') -and (Test-Path -LiteralPath $SchMultipageLibPath)
$needsSchContract = ($origBody -match 'sch_contract\.js') -and (Test-Path -LiteralPath $SchContractLibPath)
$needsSchGeometryCheck = ($origBody -match 'sch_geometry_check\.js') -and (Test-Path -LiteralPath $SchGeometryCheckLibPath)
$needsCommandGroupGuard = ($origBody -match 'command_group_guard\.js') -and (Test-Path -LiteralPath $CommandGroupGuardLibPath)
$needsAnyLib = $needsPadGeom -or $needsRouteDrc -or $needsGndIsland -or $needsEvidenceStatus -or $needsMutationOutcome -or $needsReviewChecksV58 -or $needsSchMultipage -or $needsSchContract -or $needsSchGeometryCheck -or $needsCommandGroupGuard
if ($argsJson.Length -gt 10000 -or $needsAnyLib) {
  $wrapId = [guid]::NewGuid().ToString('N').Substring(0, 10)
  $wrapperPath = Join-Path $env:TEMP "lceda_wrap_${Tool}_$wrapId.js"
  $libPreamble = ''
  if ($needsPadGeom) {
    $libSrc = [IO.File]::ReadAllText($padGeomLibPath, [Text.Encoding]::UTF8)
    $libPreamble += "const __LCEDA_PAD_GEOM_MOD__ = (() => { const module = { exports: {} }; const exports = module.exports;`n" + $libSrc + "`nreturn module.exports; })();`n"
  }
  if ($needsRouteDrc) {
    $libSrc = [IO.File]::ReadAllText($routeDrcLibPath, [Text.Encoding]::UTF8)
    $libPreamble += "const __LCEDA_ROUTE_DRC_MOD__ = (() => { const module = { exports: {} }; const exports = module.exports;`n" + $libSrc + "`nreturn module.exports; })();`n"
  }
  if ($needsGndIsland) {
    $libSrc = [IO.File]::ReadAllText($gndIslandLibPath, [Text.Encoding]::UTF8)
    $libPreamble += "const __LCEDA_GND_ISLAND_MOD__ = (() => { const module = { exports: {} }; const exports = module.exports;`n" + $libSrc + "`nreturn module.exports; })();`n"
  }
  if ($needsEvidenceStatus) {
    $libSrc = [IO.File]::ReadAllText($evidenceStatusLibPath, [Text.Encoding]::UTF8)
    $libPreamble += "const __LCEDA_EVIDENCE_STATUS_MOD__ = (() => { const module = { exports: {} }; const exports = module.exports;`n" + $libSrc + "`nreturn module.exports; })();`n"
  }
  if ($needsMutationOutcome) {
    $libSrc = [IO.File]::ReadAllText($mutationOutcomeLibPath, [Text.Encoding]::UTF8)
    $libPreamble += "const __LCEDA_MUTATION_OUTCOME_MOD__ = (() => { const module = { exports: {} }; const exports = module.exports;`n" + $libSrc + "`nreturn module.exports; })();`n"
  }
  if ($needsReviewChecksV58) {
    $libSrc = [IO.File]::ReadAllText($ReviewChecksV58LibPath, [Text.Encoding]::UTF8)
    $libPreamble += "const __LCEDA_REVIEW_CHECKS_V58_MOD__ = (() => { const module = { exports: {} }; const exports = module.exports;`n" + $libSrc + "`nreturn module.exports; })();`n"
  }
  if ($needsSchMultipage) {
    $libSrc = [IO.File]::ReadAllText($SchMultipageLibPath, [Text.Encoding]::UTF8)
    $libPreamble += "const __LCEDA_SCH_MULTIPAGE_MOD__ = (() => { const module = { exports: {} }; const exports = module.exports;`n" + $libSrc + "`nreturn module.exports; })();`n"
  }
  if ($needsSchContract) {
    $libSrc = [IO.File]::ReadAllText($SchContractLibPath, [Text.Encoding]::UTF8)
    $libPreamble += "const __LCEDA_SCH_CONTRACT_MOD__ = (() => { const module = { exports: {} }; const exports = module.exports;`n" + $libSrc + "`nreturn module.exports; })();`n"
  }
  if ($needsSchGeometryCheck) {
    $libSrc = [IO.File]::ReadAllText($SchGeometryCheckLibPath, [Text.Encoding]::UTF8)
    $libPreamble += "const __LCEDA_SCH_GEOMETRY_CHECK_MOD__ = (() => { const module = { exports: {} }; const exports = module.exports;`n" + $libSrc + "`nreturn module.exports; })();`n"
  }
  if ($needsCommandGroupGuard) {
    $libSrc = [IO.File]::ReadAllText($CommandGroupGuardLibPath, [Text.Encoding]::UTF8)
    $libPreamble += "const __LCEDA_COMMAND_GROUP_GUARD_MOD__ = (() => { const module = { exports: {} }; const exports = module.exports;`n" + $libSrc + "`nreturn module.exports; })();`n"
  }
  if ($needsAnyLib) {
    $libPreamble += "const require = (id) => { if (String(id).indexOf('pad_geometry') >= 0) return __LCEDA_PAD_GEOM_MOD__; if (String(id).indexOf('route_drc') >= 0) return __LCEDA_ROUTE_DRC_MOD__; if (String(id).indexOf('gnd_island') >= 0) return __LCEDA_GND_ISLAND_MOD__; if (String(id).indexOf('evidence_status') >= 0) return __LCEDA_EVIDENCE_STATUS_MOD__; if (String(id).indexOf('mutation_outcome') >= 0) return __LCEDA_MUTATION_OUTCOME_MOD__; if (String(id).indexOf('review_checks_v58') >= 0) return __LCEDA_REVIEW_CHECKS_V58_MOD__; if (String(id).indexOf('sch_multipage') >= 0) return __LCEDA_SCH_MULTIPAGE_MOD__; if (String(id).indexOf('sch_contract') >= 0) return __LCEDA_SCH_CONTRACT_MOD__; if (String(id).indexOf('sch_geometry_check') >= 0) return __LCEDA_SCH_GEOMETRY_CHECK_MOD__; if (String(id).indexOf('command_group_guard') >= 0) return __LCEDA_COMMAND_GROUP_GUARD_MOD__; throw new Error('Unsupported require in invoke runtime: ' + id); };`n"
  }
  if ($argsJson.Length -gt 10000) {
    $wrapSrc = "const __LCEDA_WRAP_ARGS__ = " + $argsJson + ";`nreturn await (async (__CLI__) => {`n" + $libPreamble + $origBody + "`n})({ args: __LCEDA_WRAP_ARGS__ });`n"
    $invokeArgsPart = ''
    Write-Host ("[lceda] argsLen=" + $argsJson.Length + " > 10000，已自动切换为临时 --code-file 包装（规避 Windows 32KB 限制）") -ForegroundColor DarkGray
  } else {
    $wrapSrc = $libPreamble + $origBody + "`n"
  }
  [IO.File]::WriteAllText($wrapperPath, $wrapSrc, (New-Object Text.UTF8Encoding($false)))
  $invokeScriptPath = $wrapperPath
}
$invokeCmd = 'invoke --session ' + $sessionId + ' --code-file ' + (ConvertTo-WinArg $invokeScriptPath) + $invokeArgsPart + ' --timeout ' + $TimeoutMs
Write-Host "[lceda] invoke $Tool" -ForegroundColor DarkGray
$wait = [Math]::Ceiling($TimeoutMs / 1000) + 30
try {
  $r = Invoke-LcedaCli -CommandLine $invokeCmd -WaitSeconds $wait
} finally {
  if ($wrapperPath -and (Test-Path -LiteralPath $wrapperPath)) {
    Remove-Item -LiteralPath $wrapperPath -Force -ErrorAction SilentlyContinue
  }
}

if (-not $r.Raw) {
  $msg = if ($r.Stderr) { $r.Stderr } else { 'invoke 无返回：可能超时、会话卡死，或客户端被阻塞（在线模式下打开画布的常见表现）' }
  $hint = '；调用方超时后代码仍在编辑器里继续跑，会占住会话队列。请先 `lceda-pro session abort --session ' + $sessionId + '` 再重开，不要连环重试。'
  Write-Output (@{ ok = $false; error = @{ code = 'REQUEST_TIMEOUT'; message = $msg + $hint }; tool = $Tool; sessionId = $sessionId; outcome = 'unknown'; retryAllowed = $false; automaticRetry = $false; nextAction = 'READBACK_BEFORE_ANY_RETRY'; readbackRequired = $true } | ConvertTo-Json -Depth 8 -Compress)
  if ($script:CreatedSession -and -not $KeepSession) {
    Invoke-LcedaCli -CommandLine "session abort --session $sessionId" -WaitSeconds 20 | Out-Null
    Write-Host "[lceda] 已 abort 创建的超时会话 $sessionId" -ForegroundColor Yellow
  }
  exit 2
}

# ---- 3) 两层判定 ----
try { $envelope = $r.Raw | ConvertFrom-Json } catch {
  Write-Output (@{ ok = $false; error = @{ code = 'BAD_JSON'; message = 'CLI 返回不是合法 JSON: ' + $r.Raw.Substring(0, [Math]::Min(400, $r.Raw.Length)) }; tool = $Tool; sessionId = $sessionId; outcome = 'unknown'; retryAllowed = $false; automaticRetry = $false; nextAction = 'READBACK_BEFORE_ANY_RETRY'; readbackRequired = $true } | ConvertTo-Json -Depth 6 -Compress)
  exit 2
}

$result = if ($envelope.ok -eq $true -and $envelope.value) { $envelope.value } else { $null }
$exit = 0
if ($envelope.ok -ne $true) { $exit = 2 }
elseif ($result -and $result.ok -eq $false) { $exit = 3 }

function Build-CompactSummary {
  param($Payload, [string]$ToolName, [string]$Sid, [string]$SavedPath)
  $sum = [ordered]@{
    ok        = if ($null -ne $Payload.ok) { [bool]$Payload.ok } else { $false }
    tool      = if ($Payload.tool) { $Payload.tool } else { $ToolName }
    code      = $Payload.code
    message   = $Payload.message
    sessionId = $Sid
    savedTo   = $SavedPath
    elapsedMs = $Payload.elapsedMs
  }
  if ($Payload.warnings) {
    $wArr = @($Payload.warnings)
    $sum['warningsCount'] = $wArr.Count
    $sum['warningsSample'] = @($wArr | Select-Object -First 8)
  }
  $d = $Payload.data
  if ($d) {
    $ds = [ordered]@{}
    # 通用高频摘要字段（过滤 routeContext / pads / lines / vias / components 等巨型数组）
    $heavyKeys = @('routeContext', 'pads', 'lines', 'vias', 'primitives', 'components', 'nets', 'routes', 'ratlinesRaw', 'partsDetail', 'raw', 'items')
    foreach ($prop in $d.PSObject.Properties) {
      $k = $prop.Name
      $v = $prop.Value
      if ($heavyKeys -contains $k) {
        if ($v -is [System.Collections.IEnumerable] -and -not ($v -is [string])) {
          $ds[$k + 'Count'] = @($v).Count
        } elseif ($v -is [System.Management.Automation.PSCustomObject]) {
          $subCounts = [ordered]@{}
          foreach ($sp in $v.PSObject.Properties) {
            if ($sp.Value -is [System.Collections.IEnumerable] -and -not ($sp.Value -is [string])) {
              $subCounts[$sp.Name] = @($sp.Value).Count
            } elseif ($sp.Name -in @('boardBox', 'layers', 'status', 'valid', 'invalidPadCount', 'invalidReason')) {
              $subCounts[$sp.Name] = $sp.Value
            }
          }
          $ds[$k + 'Summary'] = $subCounts
        }
        continue
      }
      if ($v -is [System.Collections.IEnumerable] -and -not ($v -is [string])) {
        $arr = @($v)
        if ($arr.Count -gt 12) {
          $ds[$k + 'Count'] = $arr.Count
          $ds[$k + 'Sample'] = @($arr | Select-Object -First 6)
        } else {
          $ds[$k] = $arr
        }
      } else {
        $ds[$k] = $v
      }
    }
    $sum['dataSummary'] = $ds
  }
  return [pscustomobject]$sum
}

$fullOutputText = if ($Raw) {
  $r.Raw
} elseif ($result) {
  $result | ConvertTo-Json -Depth 30
} else {
  $envelope | ConvertTo-Json -Depth 30
}

$savedOutPath = $null
if ($OutFile) {
  $parentDir = Split-Path -Parent $OutFile
  if ($parentDir -and -not (Test-Path -LiteralPath $parentDir)) {
    New-Item -ItemType Directory -Path $parentDir -Force | Out-Null
  }
  [IO.File]::WriteAllText($OutFile, $fullOutputText, (New-Object Text.UTF8Encoding($false)))
  $savedOutPath = ($OutFile -replace '\\', '/')
  Write-Host ("[lceda] 全量输出已保存: $savedOutPath (" + [Math]::Round($fullOutputText.Length / 1024, 1) + " KB)") -ForegroundColor DarkGray
}

if ($Summary -and $result) {
  $compact = Build-CompactSummary -Payload $result -ToolName $Tool -Sid $sessionId -SavedPath $savedOutPath
  Write-Output ($compact | ConvertTo-Json -Depth 12)
} else {
  Write-Output $fullOutputText
}
if ($envelope.ok -ne $true -and $envelope.error) {
  Write-Host ("[lceda] CLI 失败: " + $envelope.error.code + ' / ' + $envelope.error.message) -ForegroundColor Red
} elseif ($result -and $result.ok -eq $false) {
  Write-Host ("[lceda] 业务失败: " + $result.code + ' / ' + $result.message) -ForegroundColor Red
} else {
  Write-Host ("[lceda] 成功: " + $Tool) -ForegroundColor Green
}

# ---- 4) 收尾 ----
if ($script:CreatedSession -and -not $KeepSession) {
  Invoke-LcedaCli -CommandLine "session close --session $sessionId --destroy" -WaitSeconds 20 | Out-Null
  Write-Host "[lceda] 已关闭会话 $sessionId" -ForegroundColor DarkGray
}
exit $exit
