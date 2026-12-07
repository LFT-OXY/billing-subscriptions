// 网址里的多值参数：同名参数重复出现（如 accountId=a&accountId=b），交易页、统计页与统计查询共用

/** 读多值参数，空值忽略 */
export const getAll = (p: URLSearchParams, key: string) => p.getAll(key).filter(Boolean);

/** 写多值参数：先删掉同名参数，再逐个追加非空值；返回同一个对象 */
export function setAll(p: URLSearchParams, key: string, values: readonly string[]) {
  p.delete(key);
  for (const v of values) if (v) p.append(key, v);
  return p;
}
