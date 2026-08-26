# 启动 Windows Git 源码安装流程
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path

if (-not (Get-Command bun -ErrorAction SilentlyContinue)) {
    Write-Error "Bun v1.0+ is required. Install it from https://bun.sh/"
    exit 1
}

$env:PARAX_INSTALL_METHOD = "git"
$env:PARAX_INSTALL_SOURCE = $Root
& bun (Join-Path $Root "setup.ts") @args
exit $LASTEXITCODE
