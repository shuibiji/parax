@echo off
rem @fileoverview 执行 Codex 提问回执检查
setlocal
"%SystemRoot%\System32\where.exe" bun >nul 2>&1 || (
  if not exist "%USERPROFILE%\.bun\bin\bun.exe" exit /b 0
  set "PATH=%USERPROFILE%\.bun\bin;%PATH%"
)
bun "%~dp0question-fallback-hook.ts"
exit /b %errorlevel%
