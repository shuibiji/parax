@echo off
rem @fileoverview 运行 AGY 会话清理与断流恢复检查
bun "%~dp0recovery-hook.ts" || echo {}
exit /b 0
