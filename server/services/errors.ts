/** 业务规则拒绝：message 直接给用户看；field 指向表单字段 */
export class RuleError extends Error {
  constructor(message: string, readonly field?: string, readonly status: number = 422) {
    super(message);
    this.name = 'RuleError';
  }
}
export const rule = (message: string, field?: string): never => {
  throw new RuleError(message, field);
};
/** 批量写入整批被拒：rows 是逐行错误（index 从 0 起，对应请求里的第几条） */
export interface RowError {
  index: number;
  field: string;
  message: string;
}
export class RowsRuleError extends RuleError {
  constructor(message: string, field: string, readonly rows: RowError[]) {
    super(message, field);
  }
}
class NotFoundError extends RuleError {
  constructor(message: string) {
    super(message, undefined, 404);
  }
}
export const notFound = (message: string): never => {
  throw new NotFoundError(message);
};

/** 修改类操作的结果；ok=false 表示被规则拒绝但已经记下了状态（例如提议被标为冲突） */
export interface Result<T = undefined> {
  ok: boolean;
  message: string;
  data?: T;
}
