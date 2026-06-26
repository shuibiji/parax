/**
 * @fileoverview 列全部全局偏好值 + 来源(set=用户改过 / default=走默认)。
 * 用法: bun tenet-config-list.ts
 */
import { resolveList, loadStored } from "../lib/config-store.ts";

process.stdout.write(JSON.stringify(resolveList(loadStored())));
