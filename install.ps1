# @fileoverview 从发布归档安装 Windows 版 ParaX，Setup 成功后切换当前版本
param(
    [string]$TargetHost, [string]$Version, [string]$BaseUrl = $env:PARAX_RELEASE_BASE_URL,
    [switch]$Default, [switch]$Custom, [string]$With, [string]$Model,
    [switch]$Quiet, [switch]$Repair, [switch]$Help
)
$ErrorActionPreference = 'Stop'
if ($Help) {
    Write-Output 'Usage: install.ps1 [-Version X.Y.Z] [-BaseUrl URL] [-TargetHost HOST] [-Default | -Custom] [-With LIST] [-Model NAME] [-Quiet] [-Repair]'
    return
}
if (-not $TargetHost -and -not $Repair -and
    -not (Get-Command claude -ErrorAction SilentlyContinue) -and
    -not (Get-Command codex -ErrorAction SilentlyContinue)) {
    [Console]::Error.WriteLine('Error: No Claude Code or Codex CLI found. Install one or pass -TargetHost explicitly.')
    exit 1
}
$Base = if ($BaseUrl) { $BaseUrl.TrimEnd('/') } else { 'https://github.com/shuibiji/parax/releases' }
$InstallRoot = "$env:USERPROFILE\.parax\install"
$BinDir = "$env:LOCALAPPDATA\parax\bin"
$Launcher = "$BinDir\parax.cmd"
if ((Test-Path -LiteralPath $Launcher) -and (Get-Content -LiteralPath $Launcher) -cnotcontains '@rem parax-managed-launcher') {
    throw "Refusing to overwrite unmanaged $Launcher"
}

# 检查本机 Bun 版本
# @param Exe 可执行文件路径
function Test-Bun($Exe) {
    if ($Exe -and (Test-Path -LiteralPath $Exe)) {
        $number = & $Exe --version
        return $LASTEXITCODE -eq 0 -and $number -match '^[0-9]+\.[0-9]+\.[0-9]+$' -and [version]$number -ge [version]'1.3.8'
    }
    return $false
}
$BunRoot = if ($env:BUN_INSTALL) { $env:BUN_INSTALL } else { "$env:USERPROFILE\.bun" }
$BunExe = (Get-Command bun -CommandType Application -ErrorAction SilentlyContinue).Path
if (-not (Test-Bun $BunExe)) {
    $BunExe = "$BunRoot\bin\bun.exe"
    if (-not (Test-Bun $BunExe)) {
        $Url = if ($env:PARAX_BUN_INSTALL_URL) { $env:PARAX_BUN_INSTALL_URL } else { 'https://bun.sh/install.ps1' }
        & { Invoke-RestMethod $Url | Invoke-Expression }
        if (-not (Test-Bun $BunExe)) {
            throw 'Bun 1.3.8 or newer is required.'
        }
    }
    $env:Path = "$(Split-Path -Parent $BunExe);$env:Path"
}
$SetupArgs = @()
if ($TargetHost) {
    $SetupArgs += '--host', $TargetHost
}
if ($Default) {
    $SetupArgs += '--default'
}
if ($Custom) {
    $SetupArgs += '--custom'
}
if ($With) {
    $SetupArgs += '--with', $With
}
if ($Model) {
    $SetupArgs += '--model', $Model
}
if ($Quiet) {
    $SetupArgs += '--quiet'
}
if ($Repair) {
    $SetupArgs += '--repair'
}
if ($PSBoundParameters.ContainsKey('Version')) {
    $SetupArgs += '--allow-downgrade'
} else {
    $Version = (Invoke-RestMethod "$Base/latest/download/VERSION").Trim()
}
if ($Version -notmatch '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\z') {
    throw 'Expected a release version in X.Y.Z format.'
}
$ReleaseDir = "$InstallRoot\releases\$Version"

# 核对版本目录中的包名和版本
# @param Dir 版本目录
function Test-Package($Dir) {
    if (-not (Test-Path -LiteralPath "$Dir\package.json")) {
        return $false
    }
    try {
        $pkg = Get-Content -Raw -LiteralPath "$Dir\package.json" | ConvertFrom-Json
        return $pkg.name -is [string] -and $pkg.name -ceq 'parax-skills' -and $pkg.version -is [string] -and $pkg.version -ceq $Version
    } catch {
        return $false
    }
}
if (-not (Test-Package $ReleaseDir)) {
    $Stage = "$InstallRoot\releases\.staging.$Version.$PID"
    $Archive = [IO.Path]::GetTempFileName()
    try {
        [IO.Directory]::CreateDirectory($Stage) | Out-Null
        Invoke-WebRequest -UseBasicParsing "$Base/download/v$Version/parax-$Version.tar.gz" -OutFile $Archive
        & "$env:SystemRoot\System32\tar.exe" -xzf $Archive -C $Stage
        if ($LASTEXITCODE -ne 0) {
            throw "tar.exe exited with $LASTEXITCODE"
        }
        if (-not (Test-Package $Stage)) {
            throw 'Unexpected release package name or version.'
        }
        if (Test-Path -LiteralPath $ReleaseDir) {
            Remove-Item -LiteralPath $ReleaseDir -Force -Recurse
        }
        [IO.Directory]::Move($Stage, $ReleaseDir)
    } finally {
        Remove-Item -LiteralPath $Archive -Force
        if (Test-Path -LiteralPath $Stage) {
            Remove-Item -LiteralPath $Stage -Force -Recurse
        }
    }
}
$env:PARAX_INSTALL_METHOD = 'release'
$env:PARAX_INSTALL_SOURCE = $Base
& $BunExe "$ReleaseDir\setup.ts" @SetupArgs
if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}

[IO.Directory]::CreateDirectory($BinDir) | Out-Null
Set-Content -LiteralPath $Launcher -Encoding Oem -Value @(
    '@rem parax-managed-launcher'
    '@set /p "v="<"%USERPROFILE%\.parax\install\current-version"'
    "`"$BunExe`" `"%USERPROFILE%\.parax\install\releases\%v%\bin\parax.ts`" %*"
)
$Pointer = "$InstallRoot\current-version"
[IO.File]::WriteAllText("$Pointer.$PID", "$Version`n", [Text.Encoding]::ASCII)
if ([IO.File]::Exists($Pointer)) {
    [IO.File]::Replace("$Pointer.$PID", $Pointer, [NullString]::Value)
} else {
    [IO.File]::Move("$Pointer.$PID", $Pointer)
}
$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
if (($userPath -split ';') -notcontains $BinDir) {
    [Environment]::SetEnvironmentVariable('Path', ("$BinDir;$userPath").TrimEnd(';'), 'User')
}
if (($env:Path -split ';') -notcontains $BinDir) {
    $env:Path = "$BinDir;$env:Path"
}
