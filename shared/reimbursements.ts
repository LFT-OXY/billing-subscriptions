import { z } from 'zod';
import { isIsoDate } from './dates.ts';

export const REIMBURSEMENT_PURPOSES = ['travel', 'taxi', 'server', 'other'] as const;
export const reimbursementPurposeSchema = z.enum(REIMBURSEMENT_PURPOSES, { error: '请选择有效的报销用途' });
export type ReimbursementPurpose = z.infer<typeof reimbursementPurposeSchema>;

const dateSchema = z.string({ error: '请填写 YYYY-MM-DD 格式的日期' }).refine(isIsoDate, '请填写有效的 YYYY-MM-DD 日期');
export const reimbursementVersionSchema = z.number({ error: '请提供记录版本号' }).int('版本号必须为安全整数').positive('版本号必须大于零');

export const reimbursementInputSchema = z.strictObject({
  title: z.string({ error: '请填写报销事项' }).trim().min(1, '请填写报销事项').max(120, '报销事项不能超过 120 字'),
  purpose: reimbursementPurposeSchema,
  amount: z.number({ error: '申请金额必须为人民币整数分' }).int('申请金额必须为安全整数分').positive('申请金额必须大于零'),
  submittedOn: dateSchema,
  note: z.string({ error: '备注必须为文字' }).max(2000, '备注不能超过 2000 字').default(''),
});
export type ReimbursementInput = z.input<typeof reimbursementInputSchema>;

export const reimbursementSchema = reimbursementInputSchema.extend({
  id: z.string().min(1),
  paidOn: dateSchema.nullable(),
  version: reimbursementVersionSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Reimbursement = z.infer<typeof reimbursementSchema>;

export const reimbursementUpdateSchema = reimbursementInputSchema.extend({ version: reimbursementVersionSchema });
export const reimbursementStateSchema = z.strictObject({ version: reimbursementVersionSchema });

const queryInteger = (fallback: number, min: number, max: number) => z.string().regex(/^\d+$/, '必须为非负整数').transform(Number)
  .pipe(z.number().int('必须为安全整数').min(min).max(max)).optional().transform(value => value ?? fallback);
export const reimbursementQuerySchema = z.strictObject({
  status: z.enum(['pending', 'paid'], { error: '状态必须为 pending 或 paid' }).optional(),
  purpose: reimbursementPurposeSchema.optional(),
  keyword: z.string().trim().max(200, '搜索文字不能超过 200 字').optional(),
  limit: queryInteger(100, 1, 100),
  offset: queryInteger(0, 0, Number.MAX_SAFE_INTEGER),
});

export const reimbursementListSchema = z.strictObject({
  items: z.array(reimbursementSchema),
  hasMore: z.boolean(),
  summary: z.strictObject({
    pendingAmount: z.number().int().nonnegative(),
    paidAmount: z.number().int().nonnegative(),
    pendingCount: z.number().int().nonnegative(),
    paidCount: z.number().int().nonnegative(),
  }),
});
export type ReimbursementList = z.infer<typeof reimbursementListSchema>;
