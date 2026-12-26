@echo off
rem @fileoverview 让 Claude Code 通过 Bun 执行 API 中断恢复 Hook
setlocal
"%SystemRoot%\System32\where.exe" bun >nul 2>&1 || (
  if not exist "%USERPROFILE%\.bun\bin\bun.exe" exit /b 0
  set "PATH=%USERPROFILE%\.bun\bin;%PATH%"
)
bun "%~dp0recovery-hook.ts"
exit /b 0
