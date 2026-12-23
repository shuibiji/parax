@echo off
rem @fileoverview 执行 Codex 提问回执检查
bun "%~dp0question-fallback-hook.ts"
exit /b %errorlevel%
