#!/usr/bin/env bun
/**
 * @fileoverview 将 Codex 命令行请求转交给统一代理入口
 */
import {agentMain} from "./parax-agent.ts";

if (import.meta.main) {
    process.exitCode = agentMain(process.argv.slice(2), true);
}
