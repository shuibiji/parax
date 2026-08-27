/**
 * @fileoverview 提供真实 npm 打包与安装夹具使用的共享常量
 */
import {tmpdir} from "node:os";
import {join} from "node:path";

// 初始化失败时使用的不可用目录
export const UNINITIALIZED_DIR = join(tmpdir(), "parax-fixture-dir-not-initialized");

// 真实打包和安装夹具的超时上限
export const PACK_INSTALL_TIMEOUT_MS = 120_000;
