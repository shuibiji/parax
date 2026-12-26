@echo off
rem @fileoverview 运行 AGY 会话清理与断流恢复检查
setlocal
"%SystemRoot%\System32\where.exe" bun >nul 2>&1 || (
  if exist "%USERPROFILE%\.bun\bin\bun.exe" set "PATH=%USERPROFILE%\.bun\bin;%PATH%"
)
bun "%~dp0recovery-hook.ts" || echo {}
exit /b 0
