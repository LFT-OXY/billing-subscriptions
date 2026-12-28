/**
 * 名称必填的同一条规则（账户、分类、商户及别名、订阅共用）：不是字符串，或只含空白、默认可忽略字符（零宽字符等）、
 * 控制字符、U+FFF9 至 U+FFFB、U+070F 时算没填，返回空串；否则返回去掉首尾空白的名称，中间的格式字符原样保留
 */
export function filledName(name: unknown): string {
  return typeof name !== 'string' || /^[\s\p{Default_Ignorable_Code_Point}\p{Cc}\uFFF9-\uFFFB\u070F]*$/u.test(name) ? '' : name.trim();
}
