@echo off
rem @fileoverview 命令检查进程失败时要求逐次确认
setlocal
"%SystemRoot%\System32\where.exe" bun >nul 2>&1 && goto run
if not defined BUN_INSTALL goto profile
if not exist "%BUN_INSTALL%\bin\bun.exe" goto profile
set "PATH=%BUN_INSTALL%\bin;%PATH%"
goto run
:profile
if exist "%USERPROFILE%\.bun\bin\bun.exe" set "PATH=%USERPROFILE%\.bun\bin;%PATH%"
:run
set "out=%TEMP%\parax-%RANDOM%-%RANDOM%.tmp"
bun "%~dp0safety-hook.ts" >"%out%"
if not "%errorlevel%"=="0" goto fallback
for %%F in ("%out%") do if %%~zF equ 0 goto fallback
type "%out%"
goto done
:fallback
echo {"decision":"force_ask","reason":"[careful] Command checks could not run."}
:done
del /q "%out%"
exit /b 0
