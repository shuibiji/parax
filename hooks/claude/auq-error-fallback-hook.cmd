@echo off
rem @fileoverview 让 Claude Code 通过 Bun 执行对应的 TypeScript Hook
bun "%~dp0auq-error-fallback-hook.ts"
exit /b %errorlevel%
