@echo off
rem @fileoverview 执行 Codex 断流诊断
setlocal
"%SystemRoot%\System32\where.exe" bun >nul 2>&1 || (
  if not exist "%USERPROFILE%\.bun\bin\bun.exe" exit /b 0
  set "PATH=%USERPROFILE%\.bun\bin;%PATH%"
)
bun "%~dp0recovery-hook.ts"
exit /b %errorlevel%
