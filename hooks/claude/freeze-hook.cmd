@echo off
rem @fileoverview 执行 Freeze 检查，依赖不可用时返回拒绝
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
bun "%~dp0freeze-hook.ts" >"%out%"
if not "%errorlevel%"=="0" goto fallback
type "%out%"
goto done
:fallback
echo {"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"[freeze] Edit checks could not run; verify the Hook installation before proceeding."}}
:done
del /q "%out%"
exit /b 0
