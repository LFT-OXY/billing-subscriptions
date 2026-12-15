import { randomUUID } from 'node:crypto';
import { and, desc, eq, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { todayIn } from '../../shared/dates.ts';
import { zhCN as t } from '../../shared/i18n/zh-CN.ts';
import {
  reimbursementInputSchema, reimbursementQuerySchema, reimbursementSchema, reimbursementStateSchema,
  reimbursementUpdateSchema, reimbursementVersionSchema, type Reimbursement, type ReimbursementList,
} from '../../shared/reimbursements.ts';
import type { DB } from '../db/index.ts';
import { reimbursements, userSettings } from '../db/schema.ts';
import { notFound, rule, RuleError, type Result } from './errors.ts';
import { reimbursementMessages as m } from './reimbursement-messages.ts';

function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const field = issue?.path[0] ?? (issue?.code === 'unrecognized_keys' ? issue.keys[0] : undefined);
  return rule(issue?.message ?? m.invalid, typeof field === 'string' ? field : undefined);
}
const publicRecord = ({ userId: _userId, ...record }: typeof reimbursements.$inferSelect): Reimbursement => record;
const backupSchema = z.array(reimbursementSchema.extend({ note: reimbursementInputSchema.shape.note.removeDefault() })).refine(
  rows => new Set(rows.map(row => row.id)).size === rows.length,
);

export function exportReimbursements(db: DB, userId: string): Reimbursement[] {
  return db.select().from(reimbursements).where(eq(reimbursements.userId, userId)).orderBy(sql`rowid`).all().map(publicRecord);
}
export function parseReimbursementBackup(input: unknown): Reimbursement[] {
  const result = backupSchema.safeParse(input === undefined ? [] : input);
  if (!result.success) return rule(t.rule.restoreInvalid, 'reimbursements');
  return result.data;
}
export function restoreReimbursements(db: DB, userId: string, rows: Reimbursement[]) {
  for (const row of rows) db.insert(reimbursements).values({ ...row, id: randomUUID(), userId }).run();
}

export class ReimbursementService {
  constructor(private readonly db: DB, private readonly userId: string, private readonly now: () => Date) {}

  private settings() {
    const settings = this.db.select().from(userSettings).where(eq(userSettings.userId, this.userId)).get();
    if (!settings?.reimbursementsEnabled) throw new RuleError(m.disabled, undefined, 403);
    return settings;
  }
  private record(id: string, version: number) {
    const record = this.db.select().from(reimbursements).where(and(eq(reimbursements.userId, this.userId), eq(reimbursements.id, id))).get();
    if (!record) return notFound(m.notFound);
    if (record.version !== version) throw new RuleError(m.versionConflict, 'version', 409);
    return record;
  }
  private nextVersion(version: number) {
    if (version === Number.MAX_SAFE_INTEGER) return rule(m.versionOverflow, 'version');
    return version + 1;
  }

  list(input: unknown = {}): ReimbursementList {
    return this.db.transaction(() => {
      this.settings();
      const query = parse(reimbursementQuerySchema, input);
      const keyword = query.keyword?.toLowerCase();
      const rows = this.db.select().from(reimbursements).where(and(
        eq(reimbursements.userId, this.userId),
        query.status === 'pending' ? isNull(reimbursements.paidOn) : query.status === 'paid' ? isNotNull(reimbursements.paidOn) : undefined,
        query.purpose ? eq(reimbursements.purpose, query.purpose) : undefined,
        keyword ? or(sql`instr(lower(${reimbursements.title}), ${keyword}) > 0`, sql`instr(lower(${reimbursements.note}), ${keyword}) > 0`) : undefined,
      )).orderBy(desc(reimbursements.submittedOn), desc(reimbursements.createdAt), desc(reimbursements.id)).limit(query.limit + 1).offset(query.offset).all();
      const summary: ReimbursementList['summary'] = { pendingAmount: 0, paidAmount: 0, pendingCount: 0, paidCount: 0 };
      for (const row of this.db.select({ amount: reimbursements.amount, paidOn: reimbursements.paidOn }).from(reimbursements).where(eq(reimbursements.userId, this.userId)).all()) {
        if (row.paidOn === null) {
          summary.pendingAmount += row.amount;
          summary.pendingCount++;
        } else {
          summary.paidAmount += row.amount;
          summary.paidCount++;
        }
        if (!Number.isSafeInteger(summary.pendingAmount) || !Number.isSafeInteger(summary.paidAmount)) rule(m.summaryOverflow);
      }
      return { items: rows.slice(0, query.limit).map(publicRecord), hasMore: rows.length > query.limit, summary };
    });
  }

  create(input: unknown): Result<Reimbursement> {
    return this.db.transaction(() => {
      this.settings();
      const values = parse(reimbursementInputSchema, input);
      const timestamp = this.now().toISOString();
      const row = this.db.insert(reimbursements).values({ ...values, id: randomUUID(), userId: this.userId, createdAt: timestamp, updatedAt: timestamp }).returning().get();
      return { ok: true, message: m.created, data: publicRecord(row) };
    });
  }
  update(id: string, input: unknown): Result<Reimbursement> {
    return this.db.transaction(() => {
      this.settings();
      const { version, ...values } = parse(reimbursementUpdateSchema, input);
      const current = this.record(id, version);
      const row = this.db.update(reimbursements).set({ ...values, version: this.nextVersion(current.version), updatedAt: this.now().toISOString() })
        .where(and(eq(reimbursements.id, id), eq(reimbursements.userId, this.userId), eq(reimbursements.version, version))).returning().get();
      return { ok: true, message: m.updated, data: publicRecord(row) };
    });
  }
  private setPaid(id: string, input: unknown, paid: boolean): Result<Reimbursement> {
    return this.db.transaction(() => {
      const settings = this.settings();
      const { version } = parse(reimbursementStateSchema, input);
      const current = this.record(id, version);
      const message = paid ? m.paid : m.pending;
      if ((current.paidOn !== null) === paid) return { ok: true, message, data: publicRecord(current) };
      const now = this.now();
      const row = this.db.update(reimbursements).set({ paidOn: paid ? todayIn(settings.timezone, now) : null, version: this.nextVersion(current.version), updatedAt: now.toISOString() })
        .where(and(eq(reimbursements.id, id), eq(reimbursements.userId, this.userId), eq(reimbursements.version, version))).returning().get();
      return { ok: true, message, data: publicRecord(row) };
    });
  }
  markPaid(id: string, input: unknown) { return this.setPaid(id, input, true); }
  markPending(id: string, input: unknown) { return this.setPaid(id, input, false); }

  delete(id: string, input: unknown): Result {
    return this.db.transaction(() => {
      this.settings();
      const { version } = parse(z.strictObject({ version: z.string().regex(/^\d+$/, '请提供有效的记录版本号').transform(Number).pipe(reimbursementVersionSchema) }), { version: input });
      this.record(id, version);
      this.db.delete(reimbursements).where(and(eq(reimbursements.id, id), eq(reimbursements.userId, this.userId), eq(reimbursements.version, version))).run();
      return { ok: true, message: m.deleted };
    });
  }
}
