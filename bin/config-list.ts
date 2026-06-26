/** 列全部偏好+来源(set/default)。stdout=JSON。 用法: bun config-list.ts */
import { resolveList, loadStored } from "../lib/config-store.ts";
process.stdout.write(JSON.stringify(resolveList(loadStored())));
