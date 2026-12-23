@echo off
rem @fileoverview 执行 Codex 断流诊断
bun "%~dp0recovery-hook.ts"
exit /b %errorlevel%
