import { sql } from 'drizzle-orm';
import { blob, index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { GLASS_TINTS } from '../../shared/settings.ts';
import { SUBSCRIPTION_ICON_TYPES } from '../../shared/subscription-icons.ts';
import { REIMBURSEMENT_PURPOSES } from '../../shared/reimbursements.ts';

// 约定：金额为整数最小单位；日期 'YYYY-MM-DD'；时间戳 ISO 字符串；JSON 列存文本。
// 每张账本数据表都带 ledger_id（目前每个用户一个账本，以后可扩展共享账本而不迁移）。
const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;
const id = () => text('id').primaryKey();
const ledgerId = () => text('ledger_id').notNull().references(() => ledgers.id, { onDelete: 'cascade' });
const createdAt = () => text('created_at').notNull().default(now);

export const users = sqliteTable('users', {
  id: id(),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: text('role', { enum: ['admin', 'user'] }).notNull().default('user'),
  status: text('status', { enum: ['active', 'disabled'] }).notNull().default('active'),
  totpSecret: text('totp_secret'),
  totpEnabled: integer('totp_enabled', { mode: 'boolean' }).notNull().default(false),
  totpLastStep: integer('totp_last_step'),
  onboardedAt: text('onboarded_at'),
  lastLoginAt: text('last_login_at'),
  createdAt: createdAt(),
});

export const ledgers = sqliteTable('ledgers', {
  id: id(),
  ownerUserId: text('owner_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  createdAt: createdAt(),
});

export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(), // 会话令牌的 SHA-256
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: createdAt(),
  expiresAt: text('expires_at').notNull(),
  lastSeenAt: text('last_seen_at').notNull().default(now),
});

export const invites = sqliteTable('invites', {
  id: id(),
  tokenHash: text('token_hash').notNull().unique(),
  createdBy: text('created_by').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: text('expires_at').notNull(),
  usedAt: text('used_at'),
  usedBy: text('used_by'),
  createdAt: createdAt(),
});

/** P3 的 MCP 令牌：只存哈希，带权限档位（read / submit / confirm） */
export const apiTokens = sqliteTable('api_tokens', {
  id: id(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  ledgerId: ledgerId(),
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  scope: text('scope', { enum: ['read', 'submit', 'confirm'] }).notNull(),
  createdAt: createdAt(),
  lastUsedAt: text('last_used_at'),
  revokedAt: text('revoked_at'),
});

/** 可选主题：数据库枚举、设置接口与恢复备份的校验共用 */
export const THEMES = ['light', 'dark', 'system'] as const;
export type Theme = (typeof THEMES)[number];
export const isTheme = (x: unknown): x is Theme => THEMES.includes(x as Theme);

export const userSettings = sqliteTable('user_settings', {
  userId: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  timezone: text('timezone').notNull().default('Asia/Shanghai'),
  theme: text('theme', { enum: THEMES }).notNull().default('system'),
  reduceMotion: integer('reduce_motion', { mode: 'boolean' }).notNull().default(false),
  glassTint: text('glass_tint', { enum: GLASS_TINTS }).notNull().default('clear'),
  reimbursementsEnabled: integer('reimbursements_enabled', { mode: 'boolean' }).notNull().default(false),
});

export const reimbursements = sqliteTable('reimbursements', {
  id: id(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  purpose: text('purpose', { enum: REIMBURSEMENT_PURPOSES }).notNull(),
  amount: integer('amount').notNull(),
  submittedOn: text('submitted_on').notNull(),
  note: text('note').notNull().default(''),
  paidOn: text('paid_on'),
  version: integer('version').notNull().default(1),
  createdAt: createdAt(),
  updatedAt: text('updated_at').notNull().default(now),
}, (t) => [index('reimbursements_user_submitted').on(t.userId, t.submittedOn, t.createdAt, t.id)]);

export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

/** 来源（界面称「来源」，表名沿用 accounts）：只是标签，不记余额 */
export const accounts = sqliteTable('accounts', {
  id: id(),
  ledgerId: ledgerId(),
  name: text('name').notNull(),
  type: text('type', { enum: ['cash', 'debit', 'credit', 'credit_line', 'platform'] }).notNull(),
  currency: text('currency', { enum: ['CNY', 'USD', 'JPY'] }).notNull().default('CNY'),
  last4: text('last4'),
  archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
  sort: integer('sort').notNull().default(0),
  version: integer('version').notNull().default(1),
  createdAt: createdAt(),
});

export const categories = sqliteTable('categories', {
  id: id(),
  ledgerId: ledgerId(),
  name: text('name').notNull(),
  parentId: text('parent_id'),
  kind: text('kind', { enum: ['expense', 'income'] }).notNull(),
  sort: integer('sort').notNull().default(0),
  builtinKey: text('builtin_key'),
}, (t) => [index('categories_ledger').on(t.ledgerId)]);

export const merchants = sqliteTable('merchants', {
  id: id(),
  ledgerId: ledgerId(),
  name: text('name').notNull(),
  categoryId: text('category_id'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('merchants_ledger_name').on(t.ledgerId, t.name)]);

export const merchantAliases = sqliteTable('merchant_aliases', {
  id: id(),
  ledgerId: ledgerId(),
  merchantId: text('merchant_id').notNull().references(() => merchants.id, { onDelete: 'cascade' }),
  alias: text('alias').notNull(),
}, (t) => [index('aliases_ledger').on(t.ledgerId)]);

/** 商户 → 分类规则（source=learned 为确认草稿时学到的） */
export const categoryRules = sqliteTable('category_rules', {
  id: id(),
  ledgerId: ledgerId(),
  merchantId: text('merchant_id').notNull().references(() => merchants.id, { onDelete: 'cascade' }),
  categoryId: text('category_id').notNull(),
  source: text('source', { enum: ['learned', 'manual'] }).notNull(),
  learnedOn: text('learned_on').notNull(),
}, (t) => [uniqueIndex('rules_ledger_merchant').on(t.ledgerId, t.merchantId)]);

/** 撤销合并所需的快照：被并入商户的原始行、别名、规则，被迁移的交易与草稿（原商户与显示名），新加到保留商户上的别名 */
export interface MergeSnapshot {
  merchants: { id: string; name: string; categoryId: string | null; createdAt: string }[];
  aliases: { id: string; merchantId: string; alias: string }[];
  rules: { id: string; merchantId: string; categoryId: string; source: 'learned' | 'manual'; learnedOn: string }[];
  /** 保留商户原来没有规则时，改指保留商户的那条被并入规则 */
  movedRuleId: string | null;
  transactions: { id: string; merchantId: string; merchantName: string }[];
  drafts: { id: string; merchantId: string; merchantName: string }[];
  addedAliasIds: string[];
}
/** 商户合并记录：不进全量导出（恢复时 ID 全部重新生成，快照无法对应）。保留商户可能之后被删或并入别处，不加外键 */
export const merchantMerges = sqliteTable('merchant_merges', {
  id: id(),
  ledgerId: ledgerId(),
  keepId: text('keep_id').notNull(),
  keepName: text('keep_name').notNull(),
  snapshot: text('snapshot', { mode: 'json' }).$type<MergeSnapshot>().notNull(),
  createdAt: createdAt(),
  undoneAt: text('undone_at'),
}, (t) => [index('merges_ledger_keep').on(t.ledgerId, t.keepId)]);

export const payMethodMaps = sqliteTable('pay_method_maps', {
  ledgerId: ledgerId(),
  platform: text('platform').notNull(),
  raw: text('raw').notNull(),
  accountId: text('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
}, (t) => [primaryKey({ columns: [t.ledgerId, t.platform, t.raw] })]);

export const importBatches = sqliteTable('import_batches', {
  id: id(),
  ledgerId: ledgerId(),
  platform: text('platform').notNull(),
  format: text('format').notNull(),
  fileName: text('file_name').notNull(),
  fileHash: text('file_hash'),
  filePath: text('file_path'),
  rowCount: integer('row_count').notNull().default(0),
  draftCount: integer('draft_count').notNull().default(0),
  skippedClosed: integer('skipped_closed').notNull().default(0),
  skippedDuplicate: integer('skipped_duplicate').notNull().default(0),
  skippedNonConsumption: integer('skipped_non_consumption').notNull().default(0),
  skippedMalformed: integer('skipped_malformed').notNull().default(0),
  needsManual: integer('needs_manual').notNull().default(0),
  status: text('status', { enum: ['active', 'undone'] }).notNull().default('active'),
  importedAt: text('imported_at').notNull().default(now),
  undoneAt: text('undone_at'),
  undoSummary: text('undo_summary', { mode: 'json' }).$type<{ deleted: number; kept: number; dropped: number }>(),
});

export const transactions = sqliteTable('transactions', {
  id: id(),
  ledgerId: ledgerId(),
  kind: text('kind', { enum: ['expense', 'income', 'refund'] }).notNull(),
  date: text('date').notNull(),
  time: text('time'),
  amount: integer('amount').notNull(),
  currency: text('currency', { enum: ['CNY', 'USD', 'JPY'] }).notNull(),
  accountId: text('account_id').notNull().references(() => accounts.id),
  originalAmount: integer('original_amount'),
  originalCurrency: text('original_currency', { enum: ['CNY', 'USD', 'JPY'] }),
  merchantId: text('merchant_id'),
  merchantName: text('merchant_name').notNull().default(''),
  categoryId: text('category_id'),
  note: text('note').notNull().default(''),
  source: text('source', { enum: ['manual', 'alipay', 'wechat', 'ai', 'subscription-auto', 'subscription-paid'] }).notNull(),
  platform: text('platform'),
  platformTxId: text('platform_tx_id'),
  merchantOrderId: text('merchant_order_id'),
  counterparty: text('counterparty'),
  payMethodRaw: text('pay_method_raw'),
  statusRaw: text('status_raw'),
  rawRow: text('raw_row', { mode: 'json' }).$type<Record<string, string>>(),
  batchId: text('batch_id'),
  refundOf: text('refund_of'),
  draftId: text('draft_id'),
  version: integer('version').notNull().default(1),
  createdAt: createdAt(),
  updatedAt: text('updated_at').notNull().default(now),
}, (t) => [
  index('tx_ledger_date').on(t.ledgerId, t.date),
  index('tx_ledger_account').on(t.ledgerId, t.accountId),
  uniqueIndex('tx_ledger_platform_txid').on(t.ledgerId, t.platform, t.platformTxId),
]);

export const drafts = sqliteTable('drafts', {
  id: id(),
  ledgerId: ledgerId(),
  kind: text('kind', { enum: ['transaction', 'subscription', 'modify', 'delete'] }).notNull(),
  source: text('source', { enum: ['alipay', 'wechat', 'ai', 'manual'] }).notNull(),
  batchId: text('batch_id'),
  status: text('status', { enum: ['pending', 'confirmed', 'discarded'] }).notNull().default('pending'),
  flags: text('flags', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
  payload: text('payload', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
  resultId: text('result_id'),
  idempotencyKey: text('idempotency_key'),
  // AI 草稿：提交时的令牌名称快照与来源说明；requestHash 只在带幂等键的那条（批次第一条）上，用于判断同键是否同内容
  tokenName: text('token_name'),
  sourceNote: text('source_note'),
  requestHash: text('request_hash'),
  // 导入去重用：与 payload 中的平台、单号相同，单独成列便于查询
  platform: text('platform'),
  platformTxId: text('platform_tx_id'),
  createdAt: createdAt(),
  resolvedAt: text('resolved_at'),
}, (t) => [
  index('drafts_ledger_status').on(t.ledgerId, t.status),
  index('drafts_ledger_platform_txid').on(t.ledgerId, t.platform, t.platformTxId),
  uniqueIndex('drafts_ledger_idem').on(t.ledgerId, t.idempotencyKey),
]);

/**
 * AI 经 MCP 直接改分类与商户（不进草稿箱）的幂等记录：同一账本内幂等键唯一，存请求指纹与第一次返回的对象，
 * 同键同内容原样返回、同键不同内容拒绝。只在操作成功时写入；不进导出，恢复时清空。
 */
export const aiCatalogOps = sqliteTable('ai_catalog_ops', {
  id: id(),
  ledgerId: ledgerId(),
  idempotencyKey: text('idempotency_key').notNull(),
  requestHash: text('request_hash').notNull(),
  result: text('result', { mode: 'json' }).$type<unknown>().notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('ai_catalog_ops_ledger_idem').on(t.ledgerId, t.idempotencyKey)]);

export const subscriptions = sqliteTable('subscriptions', {
  id: id(),
  ledgerId: ledgerId(),
  name: text('name').notNull(),
  icon: text('icon').notNull().default(''),
  amount: integer('amount').notNull(),
  currency: text('currency', { enum: ['CNY', 'USD', 'JPY'] }).notNull(),
  accountId: text('account_id').notNull().references(() => accounts.id),
  cycleUnit: text('cycle_unit', { enum: ['day', 'week', 'month', 'year'] }).notNull(),
  cycleEvery: integer('cycle_every').notNull().default(1),
  startDate: text('start_date').notNull(),
  anchorDay: integer('anchor_day').notNull(),
  /** 从这天起生成扣费期（默认添加订阅的当天），避免补出大量历史期数 */
  trackFrom: text('track_from').notNull(),
  trialEnd: text('trial_end'),
  trialAmount: integer('trial_amount').notNull().default(0),
  status: text('status', { enum: ['active', 'no-renew', 'cancelled'] }).notNull().default('active'),
  endsOn: text('ends_on'),
  categoryId: text('category_id'),
  /** 到期自动记一笔：打开时扣费日当天记一笔支出；关掉时只提醒不记账 */
  autoPost: integer('auto_post', { mode: 'boolean' }).notNull().default(true),
  /** 重新打开自动记账的那天：只自动记这天及以后到期的期，之前已过扣费日的保持「已到期」；新建时为空 */
  autoPostFrom: text('auto_post_from'),
  remindDays: integer('remind_days').notNull().default(3),
  note: text('note').notNull().default(''),
  version: integer('version').notNull().default(1),
  createdAt: createdAt(),
});

/** 附件只收这几种类型（按文件内容判断）；数据库枚举与恢复校验共用 */
export const ATTACHMENT_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'] as const;
export type AttachmentType = (typeof ATTACHMENT_TYPES)[number];
/**
 * 附件：内容以 BLOB 存库（整库备份只含数据库文件）。三个归属列同一时刻只有一个有值：
 * 待处理草稿上 → draftId；确认后转挂到生成或被修改的交易 / 订阅，draftId 清空。记录被删时级联删除。
 * 幂等键与请求指纹只用于 AI 上传，按账本唯一（与草稿的幂等键分开）。
 */
export const attachments = sqliteTable('attachments', {
  id: id(),
  ledgerId: ledgerId(),
  draftId: text('draft_id').references(() => drafts.id, { onDelete: 'cascade' }),
  transactionId: text('transaction_id').references(() => transactions.id, { onDelete: 'cascade' }),
  subscriptionId: text('subscription_id').references(() => subscriptions.id, { onDelete: 'cascade' }),
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type', { enum: ATTACHMENT_TYPES }).notNull(),
  size: integer('size').notNull(),
  content: blob('content', { mode: 'buffer' }).notNull(),
  idempotencyKey: text('idempotency_key'),
  requestHash: text('request_hash'),
  createdAt: createdAt(),
}, (t) => [
  index('attachments_draft').on(t.draftId),
  index('attachments_tx').on(t.transactionId),
  index('attachments_sub').on(t.subscriptionId),
  uniqueIndex('attachments_ledger_idem').on(t.ledgerId, t.idempotencyKey),
]);

/**
 * 订阅上传的图标图片：内容以 BLOB 存库，按账本隔离；订阅的 icon 列以 `upload:<id>` 指向它。
 * 新建订阅时先上传再保存，所以不挂订阅外键；账本删除时级联删除。
 */
export const subscriptionIcons = sqliteTable('subscription_icons', {
  id: id(),
  ledgerId: ledgerId(),
  mimeType: text('mime_type', { enum: SUBSCRIPTION_ICON_TYPES }).notNull(),
  size: integer('size').notNull(),
  content: blob('content', { mode: 'buffer' }).notNull(),
  createdAt: createdAt(),
});

export const subscriptionPeriods = sqliteTable('subscription_periods', {
  id: id(),
  ledgerId: ledgerId(),
  subscriptionId: text('subscription_id').notNull().references(() => subscriptions.id, { onDelete: 'cascade' }),
  due: text('due').notNull(),
  expected: integer('expected').notNull(),
  currency: text('currency', { enum: ['CNY', 'USD', 'JPY'] }).notNull(),
  trial: integer('trial', { mode: 'boolean' }).notNull().default(false),
  state: text('state', { enum: ['scheduled', 'paid', 'skipped', 'trial'] }).notNull(),
  /** 这一期自动记的那一笔；那笔被删除时这一期转为已跳过 */
  matchedTxId: text('matched_tx_id'),
}, (t) => [
  uniqueIndex('periods_sub_due').on(t.subscriptionId, t.due),
  index('periods_ledger_due').on(t.ledgerId, t.due),
]);

/** 公共汇率（自动拉取，全站共用；只含汇率，不含任何账本数据） */
export const fxRates = sqliteTable('fx_rates', {
  date: text('date').notNull(),
  currency: text('currency').notNull(),
  rate: real('rate').notNull(),
  source: text('source').notNull(),
  fetchedAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.date, t.currency] })]);

/** 用户手动覆盖的汇率（按账本） */
export const fxOverrides = sqliteTable('fx_overrides', {
  ledgerId: ledgerId(),
  date: text('date').notNull(),
  currency: text('currency').notNull(),
  rate: real('rate').notNull(),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.ledgerId, t.date, t.currency] })]);

export const reminders = sqliteTable('reminders', {
  id: id(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  ledgerId: text('ledger_id'),
  kind: text('kind').notNull(),
  refKey: text('ref_key').notNull(),
  title: text('title').notNull(),
  link: text('link'),
  tone: text('tone').notNull().default('neutral'),
  createdAt: createdAt(),
  readAt: text('read_at'),
  /**
   * 全站单调递增、不复用的序号，由迁移 0005 的触发器在插入后从 reminder_seq（AUTOINCREMENT）取号写入。
   * 推送渠道的「不补推」水位比较它：rowid 在删掉最大一行后会被复用，不能当水位。
   */
  seq: integer('seq'),
}, (t) => [uniqueIndex('reminders_user_ref').on(t.userId, t.refKey), index('reminders_user_seq').on(t.userId, t.seq)]);

export const backups = sqliteTable('backups', {
  id: id(),
  fileName: text('file_name'),
  size: integer('size'),
  status: text('status', { enum: ['ok', 'failed'] }).notNull(),
  error: text('error'),
  createdAt: createdAt(),
});

/** 推送渠道类型 */
export const CHANNEL_TYPES = ['bark', 'telegram'] as const;
export type ChannelType = (typeof CHANNEL_TYPES)[number];
/**
 * 用户的推送渠道（每人每种一个）。config 含秘密（Bark device key）或绑定关系（Telegram chat id、用户 id、账号名），
 * 明文存库；key 接口不回显，二者导出都不含。Telegram 解绑或换 bot 后 config 清空、渠道保留类型开关。
 * types 为各提醒类型开关；sinceReminder 是启用那一刻提醒表的最大 rowid，只推比它新的提醒（不补推）。
 */
export const notifyChannels = sqliteTable('notify_channels', {
  id: id(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  type: text('type', { enum: CHANNEL_TYPES }).notNull(),
  status: text('status', { enum: ['enabled', 'disabled', 'auto-disabled'] }).notNull(),
  config: text('config', { mode: 'json' }).$type<Record<string, string>>().notNull(),
  types: text('types', { mode: 'json' }).$type<Record<string, boolean>>().notNull(),
  failCount: integer('fail_count').notNull().default(0),
  sinceReminder: integer('since_reminder').notNull().default(0),
  // 草稿汇总（只用于 Telegram）：开关、每天几点（用户时区 HH:MM）、最近一次到点处理的那一天（用户时区日期，保证每天最多一条）
  digestEnabled: integer('digest_enabled', { mode: 'boolean' }).notNull().default(true),
  digestTime: text('digest_time').notNull().default('20:00'),
  digestDay: text('digest_day'),
  createdAt: createdAt(),
  updatedAt: text('updated_at').notNull().default(now),
}, (t) => [uniqueIndex('notify_channels_user_type').on(t.userId, t.type)]);

/** 投递记录：同一提醒在同一渠道只投递一次（唯一约束保证） */
export const notifyDeliveries = sqliteTable('notify_deliveries', {
  id: id(),
  channelId: text('channel_id').notNull().references(() => notifyChannels.id, { onDelete: 'cascade' }),
  reminderId: text('reminder_id').notNull().references(() => reminders.id, { onDelete: 'cascade' }),
  status: text('status', { enum: ['pending', 'sent', 'failed'] }).notNull(),
  attempts: integer('attempts').notNull().default(0),
  error: text('error'),
  createdAt: createdAt(),
  sentAt: text('sent_at'),
}, (t) => [uniqueIndex('notify_deliveries_reminder_channel').on(t.reminderId, t.channelId)]);

/** Telegram 一次性绑定码：只存哈希，10 分钟有效，用过即失效（usedAt）；换 bot 时全部删除 */
export const telegramBindCodes = sqliteTable('telegram_bind_codes', {
  codeHash: text('code_hash').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: text('expires_at').notNull(),
  usedAt: text('used_at'),
  createdAt: createdAt(),
});

/** 汇总里一行草稿的处理状态：待处理 / 已确认 / 已丢弃 / 已在别处处理 / 需到网页处理（note 为原因） */
export interface DigestItem { draftId: string; line: string; state: 'pending' | 'confirmed' | 'discarded' | 'handled' | 'web'; note?: string }
/**
 * 发出的 Telegram 草稿汇总：按钮回调凭 id（「全部确认」）或 chat + message id 找回它，就地重绘原消息。
 * header / footer 是发送时的计数与提示，items 是列出的草稿行（含商户与金额）；每个用户每天（用户时区）最多一条。
 * 不进导出；解绑、换 bot、Telegram 账号被别人接走时删除，超过 7 天的由调度器清理，删账号或账本时级联删除
 */
export const telegramDigests = sqliteTable('telegram_digests', {
  id: id(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  ledgerId: ledgerId(),
  day: text('day').notNull(),
  chatId: text('chat_id').notNull(),
  messageId: integer('message_id'),
  header: text('header').notNull(),
  footer: text('footer').notNull(),
  items: text('items', { mode: 'json' }).$type<DigestItem[]>().notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('telegram_digests_user_day').on(t.userId, t.day), index('telegram_digests_message').on(t.chatId, t.messageId)]);
