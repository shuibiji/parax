@echo off
rem @fileoverview 执行 Codex 安全检查，运行失败时从错误通道报告原因
setlocal
"%SystemRoot%\System32\where.exe" bun >nul 2>&1 && goto run
if not defined BUN_INSTALL goto profile
if not exist "%BUN_INSTALL%\bin\bun.exe" goto profile
set "PATH=%BUN_INSTALL%\bin;%PATH%"
goto run
:profile
if exist "%USERPROFILE%\.bun\bin\bun.exe" set "PATH=%USERPROFILE%\.bun\bin;%PATH%"
:run
set "err=%TEMP%\parax-%RANDOM%-%RANDOM%.tmp"
bun "%~dp0safety-hook.ts" 2>"%err%"
set "rc=%errorlevel%"
if "%rc%"=="0" goto done
"%SystemRoot%\System32\findstr.exe" /b /l /c:"[parax] Session cleanup could not be confirmed:" "%err%" >nul 2>nul
if not errorlevel 1 goto report
set "rc=2"
<nul set /p "=[parax] Codex safety checks could not run: " >&2
:report
type "%err%" >&2
:done
del /q "%err%"
exit /b %rc%
