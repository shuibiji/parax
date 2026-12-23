@echo off
rem @fileoverview 编辑检查进程失败时拒绝写入
setlocal
set "out=%TEMP%\parax-%RANDOM%-%RANDOM%.tmp"
bun "%~dp0safety-hook.ts" >"%out%"
if not "%errorlevel%"=="0" goto fallback
for %%F in ("%out%") do if %%~zF equ 0 goto fallback
type "%out%"
goto done
:fallback
echo {"decision":"deny","reason":"[freeze] Edit checks could not run."}
:done
del /q "%out%"
exit /b 0
