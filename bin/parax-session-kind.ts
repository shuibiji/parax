#!/usr/bin/env bun
/**
 * @fileoverview 输出当前会话类型，供前言判断提问失败时怎么处理
 */

// 显式标记为 spawned 的是由其他会话派生的会话，其余都按有人在场处理
process.stdout.write(process.env["PARAX_SESSION_KIND"] === "spawned" ? "spawned" : "interactive");
