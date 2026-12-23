@echo off
rem @fileoverview 运行 AGY 提问结果检查
bun "%~dp0question-fallback-hook.ts" || echo {}
exit /b 0
