@echo off
rem @fileoverview 运行 AGY 提问结果检查
setlocal
"%SystemRoot%\System32\where.exe" bun >nul 2>&1 && goto run
if not defined BUN_INSTALL goto profile
if not exist "%BUN_INSTALL%\bin\bun.exe" goto profile
set "PATH=%BUN_INSTALL%\bin;%PATH%"
goto run
:profile
if exist "%USERPROFILE%\.bun\bin\bun.exe" set "PATH=%USERPROFILE%\.bun\bin;%PATH%"
:run
bun "%~dp0question-fallback-hook.ts" || echo {}
exit /b 0
