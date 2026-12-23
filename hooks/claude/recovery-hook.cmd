@echo off
rem @fileoverview 让 Claude Code 通过 Bun 执行 API 中断恢复 Hook
where bun >nul 2>&1 && bun "%~dp0recovery-hook.ts"
exit /b 0
