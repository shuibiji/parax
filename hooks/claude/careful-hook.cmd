@echo off
rem @fileoverview 执行 Careful 检查，依赖不可用时请求确认
setlocal
"%SystemRoot%\System32\where.exe" bun >nul 2>&1 || (
  if exist "%USERPROFILE%\.bun\bin\bun.exe" set "PATH=%USERPROFILE%\.bun\bin;%PATH%"
)
set "out=%TEMP%\parax-%RANDOM%-%RANDOM%.tmp"
bun "%~dp0careful-hook.ts" >"%out%"
if not "%errorlevel%"=="0" goto fallback
type "%out%"
goto done
:fallback
echo {"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"[careful] Safety checks could not run; verify the Hook installation before proceeding."}}
:done
del /q "%out%"
exit /b 0
