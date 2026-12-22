<#
.SYNOPSIS
  只读探测嘉立创EDA专业版 / EasyEDA Pro 桌面客户端及其内置 CLI。

.DESCRIPTION
  不安装、不启动、不关闭编辑器。只检查文件系统、PATH，并执行一次 `--help` 取版本。
  默认输出 JSON；加 -Text 输出人读摘要。

.PARAMETER Text
  人读摘要，不输出 JSON。

.PARAMETER NoProbe
  不执行 `--help`，只按路径与安装目录里的 version 文件判断。

.PARAMETER Doctor
  额外执行 `doctor` 探测正在运行的编辑器运行时。

.PARAMETER TimeoutSec
  单次探测超时秒数，默认 20。

.EXAMPLE
  powershell -NoProfile -File detect-easyeda-cli.ps1 -Text
#>
[CmdletBinding()]
param(
    [switch]$Text,
    [switch]$NoProbe,
    [switch]$Doctor,
    [ValidateRange(1, 3600)]
    [int]$TimeoutSec = 20
)

$ErrorActionPreference = 'Continue'

# ---- 候选可执行文件名 ------------------------------------------------------
# lceda-pro = 国内版（嘉立创EDA专业版），easyeda-pro = 国际版（EasyEDA Pro）
$Distributions = @(
    @{ Name = 'lceda-pro';   Product = 'JLCEDA Pro / 嘉立创EDA专业版'; Edition = 'mainland' },
    @{ Name = 'easyeda-pro'; Product = 'EasyEDA Pro';                   Edition = 'international' }
)

# 旧标准版（lceda.exe / easyeda.exe 6.x）没有 CLI，故意不列。

function Get-CandidateDirs {
    $dirs = New-Object System.Collections.Generic.List[string]

    foreach ($root in @($env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:LOCALAPPDATA)) {
        if ([string]::IsNullOrWhiteSpace($root)) { continue }
        foreach ($sub in @('lceda-pro', 'easyeda-pro', 'LCEDA-Pro', 'EasyEDA-Pro',
                           'Programs\lceda-pro', 'Programs\easyeda-pro')) {
            $dirs.Add((Join-Path $root $sub))
        }
    }
    # 允许用户用环境变量覆盖（不写入，只读）
    foreach ($envName in @('LCEDA_PRO_HOME', 'EASYEDA_PRO_HOME')) {
        $v = [Environment]::GetEnvironmentVariable($envName)
        if (-not [string]::IsNullOrWhiteSpace($v)) { $dirs.Add($v) }
    }
    return $dirs | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } | Select-Object -Unique
}

function Get-RunningEditorPaths {
    # v5.6（蒸馏 JLC_CLI_SKILL）：运行中的编辑器自带 CLI 与已启动/已加载的版本同源，
    # 多版本共存时它比 PATH 或最高版本更可靠。
    $foundPaths = New-Object System.Collections.Generic.List[string]
    if ($env:OS -eq 'Windows_NT') {
        foreach ($procName in @('lceda-pro', 'easyeda-pro')) {
            foreach ($p in @(Get-Process -Name $procName -ErrorAction SilentlyContinue)) {
                try {
                    $pp = $p.Path
                    if ($pp -and (Test-Path -LiteralPath $pp -PathType Leaf) -and -not $foundPaths.Contains($pp)) {
                        $foundPaths.Add($pp)
                    }
                } catch { }
            }
        }
    }
    return $foundPaths
}

function Invoke-CliCapture {
    param([string]$Exe, [string[]]$CliArgs, [int]$Timeout = 20)

    $proc = $null
    try {
        # v5.6：改用 System.Diagnostics.Process，才能在 GUI 子系统 CLI 上可靠拿到 ExitCode
        # （Start-Process -PassThru 在本机对 lceda-pro.exe 返回的 ExitCode 为空）。
        $psi = New-Object System.Diagnostics.ProcessStartInfo
        $psi.FileName = $Exe
        $argParts = @()
        foreach ($a in @($CliArgs)) {
            if ($null -eq $a) { $argParts += '""'; continue }
            if ($a -notmatch '[\s"]') { $argParts += $a; continue }
            $escaped = $a -replace '(\\*)"', '$1$1\"'
            $escaped = $escaped -replace '(\\+)$', '$1$1'
            $argParts += ('"' + $escaped + '"')
        }
        $psi.Arguments = ($argParts -join ' ')
        $psi.UseShellExecute = $false
        $psi.RedirectStandardOutput = $true
        $psi.RedirectStandardError = $true
        $psi.CreateNoWindow = $true
        if ($env:OS -eq 'Windows_NT') { $psi.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden }
        try {
            $psi.StandardOutputEncoding = New-Object System.Text.UTF8Encoding($false)
            $psi.StandardErrorEncoding = New-Object System.Text.UTF8Encoding($false)
        } catch { }

        $proc = [System.Diagnostics.Process]::Start($psi)
        $outTask = $proc.StandardOutput.ReadToEndAsync()
        $errTask = $proc.StandardError.ReadToEndAsync()
        if (-not $proc.WaitForExit($Timeout * 1000)) {
            try { $proc.Kill() } catch { }
            return @{ ok = $false; text = ''; reason = 'timeout'; exitCode = $null }
        }
        $null = $proc.WaitForExit(1000)
        $out = $outTask.Result
        $err = $errTask.Result
        $exitCode = $proc.ExitCode
        if ([string]::IsNullOrWhiteSpace($out)) {
            $reason = if ([string]::IsNullOrWhiteSpace($err)) { 'empty output' } else { $err.Trim() }
            return @{ ok = $false; text = ''; reason = $reason; exitCode = $exitCode }
        }

        return @{ ok = $true; text = [string]$out; reason = ''; exitCode = $exitCode }
    }
    catch {
        return @{ ok = $false; text = ''; reason = $_.Exception.Message; exitCode = $null }
    }
    finally {
        if ($proc) { try { $proc.Dispose() } catch { } }
    }
}

function Get-VersionFromText {
    param([string]$HelpText)
    if ([string]::IsNullOrWhiteSpace($HelpText)) { return $null }
    # 只在「看起来是产品抬头」的行里取版本号。
    # 直接全文找第一个 x.y.z 会被 Node 帮助里的 127.0.0.1、或路径里的数字带偏。
    foreach ($line in ($HelpText -split "`r?`n")) {
        if ([string]::IsNullOrWhiteSpace($line)) { continue }
        if ($line -notmatch '(?i)easyeda|lceda|jlc|嘉立创|EDA Pro|专业版') { continue }
        $m = [regex]::Match($line, '\b(\d+\.\d+\.\d+)\b')
        if ($m.Success) { return $m.Groups[1].Value }
    }
    # 退一步：整段里出现 4.x / 5.x 这类明显是客户端版本的号
    $m = [regex]::Match($HelpText, '\b([4-9]\.\d+\.\d+)\b')
    if ($m.Success) { return $m.Groups[1].Value }
    return $null
}

function Get-PlainVersion {
    param([string]$Text)
    # 安装目录里的 version 文件通常只写一行裸版本号，例如 "3.2.121"
    if ([string]::IsNullOrWhiteSpace($Text)) { return $null }
    $m = [regex]::Match($Text, '^\s*v?(\d+\.\d+\.\d+)\s*$')
    if ($m.Success) { return $m.Groups[1].Value }
    return $null
}

function Test-IsNodeHelp {
    param([string]$HelpText)
    if ([string]::IsNullOrWhiteSpace($HelpText)) { return $false }
    # Electron 打包的可执行文件会把 --help 交给内置 Node，
    # 输出的是 Node 自己的帮助，不是 EasyEDA CLI 的帮助。
    return ($HelpText -match 'Usage:\s+node\s' -or
            $HelpText -match '--v8-options' -or
            $HelpText -match '--heapsnapshot-near-heap-limit' -or
            $HelpText -match 'Documentation can be found at https://nodejs\.org')
}

function Test-IsEasyedaCliHelp {
    param([string]$HelpText)
    if ([string]::IsNullOrWhiteSpace($HelpText)) { return $false }
    # 真正的 CLI 帮助一定同时出现 doctor 与 invoke/session，
    # 且带 Commands: 段或 easyeda-pro <command> 用法行。
    $hasDoctor  = $HelpText -match '(?m)^\s*doctor\b'
    $hasAction  = ($HelpText -match '(?m)^\s*invoke\b') -or ($HelpText -match '(?m)^\s*session/?\s')
    $hasShape   = ($HelpText -match '<command>\s*\[options\]') -or ($HelpText -match '(?m)^Commands:')
    return ($hasDoctor -and $hasAction -and $hasShape)
}

function Test-SemverLt {
    param([string]$A, [string]$B)
    if ([string]::IsNullOrWhiteSpace($A)) { return $true }
    try {
        return ([version]$A -lt [version]$B)
    } catch { return $true }
}

# ---- 主流程 ---------------------------------------------------------------
$found = New-Object System.Collections.Generic.List[object]
$warnings = New-Object System.Collections.Generic.List[string]

foreach ($dist in $Distributions) {
    $exeName = if ($IsWindows -or $env:OS -eq 'Windows_NT') { "$($dist.Name).exe" } else { $dist.Name }
    $exePath = $null
    $installDir = $null
    $source = $null

    # 1) 运行中的编辑器（版本同源，最优先）
    $runningPaths = @(Get-RunningEditorPaths | Where-Object {
        [IO.Path]::GetFileNameWithoutExtension($_) -ieq $dist.Name
    })
    if ($runningPaths.Count -gt 0) {
        $exePath = $runningPaths[0]
        $installDir = Split-Path -Parent $exePath
        $source = 'running-editor'
    }

    # 2) PATH
    $cmd = Get-Command $dist.Name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $exePath -and $cmd) {
        $exePath = $cmd.Source
        $installDir = Split-Path -Parent $exePath
        $source = 'PATH'
    }

    # 3) 常见安装目录
    if (-not $exePath) {
        foreach ($dir in Get-CandidateDirs) {
            $try = Join-Path $dir $exeName
            if (Test-Path -LiteralPath $try -PathType Leaf) {
                $exePath = $try
                $installDir = $dir
                $source = 'common-dir'
                break
            }
        }
    }

    if (-not $exePath) { continue }

    $helpText = ''
    $probed = $false
    $cliCapable = $null
    $helpIsNode = $false
    if (-not $NoProbe) {
        $r = Invoke-CliCapture -Exe $exePath -CliArgs @('--help') -Timeout $TimeoutSec
        $probed = $true
        $helpText = $r.text
        $helpIsNode = Test-IsNodeHelp -HelpText $helpText
        $cliCapable = ($r.ok -and (Test-IsEasyedaCliHelp -HelpText $helpText))

        if (-not $r.ok -and $r.reason) {
            $warnings.Add("$($dist.Name): 执行 --help 失败（$($r.reason)）")
        }
        elseif ($helpIsNode) {
            $warnings.Add("$($dist.Name): --help 输出的是 Node/Electron 自身的帮助，不是 EasyEDA CLI。" +
                          "该安装不提供 CLI，需要桌面客户端 v4.1.70 及以上。")
        }
        elseif (-not $cliCapable) {
            $warnings.Add("$($dist.Name): --help 有输出但没有 CLI 命令表（缺 doctor/invoke/Commands），判定 CLI 不可用。")
        }
    }

    $version = if ($cliCapable) { Get-VersionFromText -HelpText $helpText }
    if (-not $version -and $env:OS -eq 'Windows_NT') {
        $version = Get-PlainVersion -Text ([Diagnostics.FileVersionInfo]::GetVersionInfo($exePath).ProductVersion)
    }
    if (-not $version -and $installDir) {
        $vf = Join-Path $installDir 'version'
        if (Test-Path -LiteralPath $vf) {
            $raw = Get-Content -LiteralPath $vf -Raw -ErrorAction SilentlyContinue
            $version = Get-PlainVersion -Text ([string]$raw)
        }
    }

    $onPath = ($null -ne $cmd)

    $found.Add([pscustomobject]@{
        distribution = $dist.Name
        edition      = $dist.Edition
        product      = $dist.Product
        installDir   = if ($installDir) { ($installDir -replace '\\', '/') } else { $null }
        executable   = if ($exePath) { ($exePath -replace '\\', '/') } else { $null }
        command      = $dist.Name
        onPath       = $onPath
        version      = $version
        cliCapable   = $cliCapable
        probed       = $probed
        helpIsNode   = $helpIsNode
        source       = $source
        running      = ($source -eq 'running-editor')
    })
}

# ---- 结论 ---------------------------------------------------------------
# 注意：不要用 [ordered]@{} —— 当值来自泛型 List 的 @() 包装时，
# PowerShell 5.1 会抛 "Argument types do not match"。显式构造更稳。
$result = New-Object System.Collections.Specialized.OrderedDictionary
$result.Add('ok', ($found.Count -gt 0))
$result.Add('ambiguous', ($found.Count -gt 1))
$result.Add('selectedReason', $null)
$result.Add('distribution', $null)
$result.Add('edition', $null)
$result.Add('product', $null)
$result.Add('installDir', $null)
$result.Add('executable', $null)
$result.Add('command', $null)
$result.Add('onPath', $null)
$result.Add('version', $null)
$result.Add('cliCapable', $null)
$result.Add('probed', $false)
$result.Add('source', $null)
$result.Add('running', $false)
$result.Add('installations', $found.ToArray())
$result.Add('warnings', $warnings.ToArray())

if ($found.Count -gt 0) {
    # 选择（v5.6）：运行中的编辑器优先，其次 CLI 可用 + 版本高；都相同则取第一个
    $best = $found | Sort-Object @{ Expression = { if ($_.running) { 0 } else { 1 } } },
                                @{ Expression = { if ($_.cliCapable) { 0 } else { 1 } } },
                                @{ Expression = { try { [version]$_.version } catch { [version]'0.0.0' } }; Descending = $true } |
            Select-Object -First 1

    $result['selectedReason'] = if ($found.Count -gt 1) {
        if ($best.running) { 'multiple installations found; picked the running editor installation' }
        else { 'multiple installations found; picked the highest CLI-capable version' }
    } else { 'single installation' }

    foreach ($k in @('distribution', 'edition', 'product', 'installDir', 'executable',
                     'command', 'onPath', 'version', 'cliCapable', 'probed', 'source', 'running')) {
        $result[$k] = $best.$k
    }

    if ($found.Count -gt 1) {
        $names = ($found | ForEach-Object { "$($_.distribution) $($_.version)" }) -join ', '
        $warnings.Add("检测到多个安装：$names。已选 $($best.distribution) $($best.version)（$($best.source)）；不要混用不同安装的 CLI。")
    }
    if (-not $best.onPath) {
        $warnings.Add("命令不在 PATH 上；请使用带引号的绝对路径：$($best.executable)")
    }
    if ($best.cliCapable -eq $false) {
        $warnings.Add('客户端存在但 CLI 不可用；需要桌面客户端 v4.1.70 及以上。')
    }
    if ($best.version -and (Test-SemverLt -A $best.version -B '4.1.70')) {
        $warnings.Add("版本 $($best.version) 低于 4.1.70，CLI 不受支持，请升级客户端。")
    }
}

# ---- 可选 doctor ---------------------------------------------------------
if ($Doctor -and $result['ok']) {
    $r = Invoke-CliCapture -Exe $best.executable -CliArgs @('doctor') -Timeout $TimeoutSec
    $doc = New-Object System.Collections.Specialized.OrderedDictionary
    $doc.Add('ok', $false)
    $doc.Add('connected', $false)
    $doc.Add('endpoint', $null)
    $doc.Add('bridgeVersion', $null)
    $doc.Add('exitCode', $r.exitCode)
    $doc.Add('versionMatch', $null)
    $doc.Add('resultChannel', $null)
    $doc.Add('passed', $false)
    $doc.Add('reasons', @())
    $doc.Add('raw', $r.text)
    $reasons = New-Object System.Collections.Generic.List[string]
    if ($r.exitCode -ne 0) { $reasons.Add("doctor 退出码非 0：$($r.exitCode)") }
    if (-not $r.ok) { $reasons.Add('doctor 无输出或无法执行：' + $r.reason) }
    if ($r.ok -and -not [string]::IsNullOrWhiteSpace($r.text)) {
        try {
            $j = $r.text | ConvertFrom-Json
            $doc['ok'] = [bool]$j.ok
            if ($j.ok -ne $true) { $reasons.Add('doctor 信封 ok !== true') }
            if ($j.value) {
                $doc['connected'] = [bool]$j.value.connected
                $doc['endpoint'] = $j.value.endpoint
                $doc['bridgeVersion'] = $j.value.bridgeVersion
                $doc['versionMatch'] = $j.value.versionMatch
                $doc['resultChannel'] = $j.value.resultChannel
                if ($j.value.connected -ne $true) { $reasons.Add('value.connected !== true') }
                if ($j.value.versionMatch -ne $true) { $reasons.Add('value.versionMatch !== true') }
                if ($j.value.resultChannel -eq $false) { $reasons.Add('value.resultChannel === false（结果通道不可用）') }
            } else { $reasons.Add('doctor 缺少 value') }
        } catch {
            $warnings.Add('doctor 输出不是合法 JSON。')
            $reasons.Add('doctor 输出不是合法 JSON')
        }
    } elseif ($r.ok -and [string]::IsNullOrWhiteSpace($r.text)) {
        $reasons.Add('doctor 无输出')
    }
    $doc['passed'] = ($reasons.Count -eq 0)
    $doc['reasons'] = $reasons.ToArray()
    if (-not $doc['passed']) { $warnings.Add('doctor 接入判据未通过：' + ($reasons -join '；')) }
    $result['doctor'] = $doc
}

# ---- Python / Node 运行时探测（v5.3 P0-2）---------------------------------
function Test-PythonRuntime {
    $info = New-Object System.Collections.Specialized.OrderedDictionary
    $info.Add('available', $false)
    $info.Add('executable', $null)
    $info.Add('version', $null)
    $info.Add('isStoreStub', $false)
    $info.Add('shapely', $false)
    $info.Add('pypdf', $false)
    $info.Add('note', $null)

    $candidates = @()
    foreach ($cmdName in @('python', 'python3', 'py')) {
        $c = Get-Command $cmdName -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($c) { $candidates += @{ name = $cmdName; path = $c.Source } }
    }
    if ($candidates.Count -eq 0) {
        $info['note'] = '未检测到 Python（本 Skill 全部工具已零依赖 Node 化，无需 Python）。'
        return $info
    }
    foreach ($cand in $candidates) {
        $p = $cand.path
        if ($p -match 'WindowsApps\\python(3)?\.exe$') {
            $info['executable'] = ($p -replace '\\', '/')
            $info['isStoreStub'] = $true
            continue
        }
        $cliArgs = if ($cand.name -eq 'py') { @('-3', '--version') } else { @('--version') }
        $r = Invoke-CliCapture -Exe $p -CliArgs $cliArgs -Timeout 5
        if ($r.ok -and $r.text -match 'Python\s+(\d+\.\d+\.\d+)') {
            $info['available'] = $true
            $info['isStoreStub'] = $false
            $info['executable'] = ($p -replace '\\', '/')
            $info['version'] = $Matches[1]
            $modArgs = if ($cand.name -eq 'py') { @('-3', '-c', 'import importlib.util as u; print(int(bool(u.find_spec("shapely"))), int(bool(u.find_spec("pypdf"))))') }
                       else { @('-c', 'import importlib.util as u; print(int(bool(u.find_spec("shapely"))), int(bool(u.find_spec("pypdf"))))') }
            $mr = Invoke-CliCapture -Exe $p -CliArgs $modArgs -Timeout 5
            if ($mr.ok -and $mr.text -match '(\d)\s+(\d)') {
                $info['shapely'] = ($Matches[1] -eq '1')
                $info['pypdf'] = ($Matches[2] -eq '1')
            }
            $info['note'] = "Python $($info['version']) 可用"
            return $info
        }
    }
    if ($info['isStoreStub']) {
        $info['note'] = '当前 python 为 Windows 应用商店占位程序（WindowsApps\python.exe）；本 Skill 全量工具为零依赖 Node，不受影响。'
    } else {
        $info['note'] = 'Python 不可用；本 Skill 全量工具为零依赖 Node，不受影响。'
    }
    return $info
}

$pyInfo = Test-PythonRuntime
$result.Add('python', $pyInfo)

$nodeCmd = Get-Command 'node' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
$nodeInfo = New-Object System.Collections.Specialized.OrderedDictionary
$nodeInfo.Add('available', ($null -ne $nodeCmd))
$nodeInfo.Add('executable', $(if ($nodeCmd) { ($nodeCmd.Source -replace '\\', '/') } else { $null }))
$nodeVer = $null
if ($nodeCmd) {
    $nr = Invoke-CliCapture -Exe $nodeCmd.Source -CliArgs @('-v') -Timeout 5
    if ($nr.ok) { $nodeVer = $nr.text.Trim() }
}
$nodeInfo.Add('version', $nodeVer)
$result.Add('node', $nodeInfo)

# 输出前把 warnings 定稿
$result['warnings'] = $warnings.ToArray()

# ---- 输出 ---------------------------------------------------------------
if ($Text) {
    if (-not $result['ok']) {
        Write-Output '未找到嘉立创EDA专业版 / EasyEDA Pro 桌面客户端。'
        Write-Output '请用户自行安装桌面客户端 v4.1.70 及以上：lceda.cn/page/download 或 easyeda.com/page/download'
        exit 1
    }
    Write-Output ("发行版    : {0} ({1})" -f $result['distribution'], $result['edition'])
    Write-Output ("产品      : {0}" -f $result['product'])
    Write-Output ("安装目录  : {0}" -f $result['installDir'])
    Write-Output ("可执行    : {0}" -f $result['executable'])
    Write-Output ("在 PATH 上: {0}" -f $result['onPath'])
    Write-Output ("发现来源  : {0} (running={1})" -f $result['source'], $result['running'])
    Write-Output ("版本      : {0}" -f $(if ($result['version']) { $result['version'] } else { '未知' }))
    Write-Output ("CLI 可用  : {0}" -f $(if ($null -eq $result['cliCapable']) { '未探测' } else { $result['cliCapable'] }))
    if ($result.Contains('doctor')) {
        $d = $result['doctor']
        Write-Output ("doctor    : connected={0} versionMatch={1} resultChannel={2} endpoint={3} runtime={4} passed={5}" -f `
            $d['connected'], $d['versionMatch'], $d['resultChannel'], $d['endpoint'], $d['bridgeVersion'], $d['passed'])
        foreach ($rn in @($d['reasons'])) { if ($rn) { Write-Output ("doctor 原因: {0}" -f $rn) } }
    }
    Write-Output ("Node.js   : available={0} version={1}" -f $nodeInfo['available'], $(if ($nodeInfo['version']) { $nodeInfo['version'] } else { '未知' }))
    Write-Output ("Python    : available={0} version={1} storeStub={2}" -f $pyInfo['available'], $(if ($pyInfo['version']) { $pyInfo['version'] } else { '无' }), $pyInfo['isStoreStub'])
    foreach ($wn in $result['warnings']) { Write-Output ("警告      : {0}" -f $wn) }
    exit 0
}

$result | ConvertTo-Json -Depth 6
if (-not $result['ok']) { exit 1 }
exit 0
