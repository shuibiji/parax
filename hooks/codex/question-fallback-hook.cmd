@echo off
rem @fileoverview 执行 Codex 提问回执检查
setlocal
"%SystemRoot%\System32\where.exe" bun >nul 2>&1 && goto run
if not defined BUN_INSTALL goto profile
if not exist "%BUN_INSTALL%\bin\bun.exe" goto profile
set "PATH=%BUN_INSTALL%\bin;%PATH%"
goto run
:profile
if not exist "%USERPROFILE%\.bun\bin\bun.exe" exit /b 0
set "PATH=%USERPROFILE%\.bun\bin;%PATH%"
:run
bun "%~dp0question-fallback-hook.ts"
exit /b %errorlevel%
