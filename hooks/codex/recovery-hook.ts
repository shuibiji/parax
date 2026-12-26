#!/usr/bin/env bun
/**
 * @fileoverview 将 Codex 原生事件交给当前会话的断流诊断逻辑
 */
import {handleCodexRecoveryHook} from "../../lib/recovery/codex-recovery.ts";

handleCodexRecoveryHook(await Bun.stdin.json().catch(error => {
    if (error instanceof SyntaxError) {
        process.exit(0);
    }
    throw error;
}));
