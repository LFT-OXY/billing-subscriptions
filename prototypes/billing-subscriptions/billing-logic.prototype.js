/*
 * PROTOTYPE — 可删除。
 * 「账单订阅」业务规则纯逻辑模块（完整原型用，ATW 任务 12-05-billing-subscriptions）。
 *
 * 要回答的问题：草稿箱确认、账单导入（去重 / 退款关联 / 付款方式映射 / 撤销批次）、
 * AI 修改提议与冲突、订阅每期核对（即将 / 宽限 / 漏扣 / 金额变化 / 跳过 / 试用 / 自动记账）、
 * 余额校准与统计口径，这些规则放在一起是否自洽、好用。
 *
 * 约束：不碰 DOM。页面只调用 reduce(state, action) 和 select.*，修改数据一律经过 reduce。
 * 金额一律用整数最小单位：人民币、美元为「分」，日元为「1 日元」。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BillingLogic = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ───────────────────────── 金额与币种 ─────────────────────────
  const CURRENCIES = {
    CNY: { symbol: '¥', digits: 2, label: '人民币' },
    USD: { symbol: '$', digits: 2, label: '美元' },
    JPY: { symbol: 'JP¥', digits: 0, label: '日元' },
  };
  const minor = (amount, cur = 'CNY') => Math.round(amount * 10 ** CURRENCIES[cur].digits);
  const major = (m, cur = 'CNY') => m / 10 ** CURRENCIES[cur].digits;
  function formatMoney(m, cur = 'CNY', opts = {}) {
    const c = CURRENCIES[cur];
    const s = Math.abs(major(m, cur)).toLocaleString('zh-CN', { minimumFractionDigits: c.digits, maximumFractionDigits: c.digits });
    const sign = m < 0 ? '−' : opts.sign && m > 0 ? '+' : '';
    return sign + c.symbol + s;
  }

  // 原型用固定月度汇率表（外币 → 人民币）。用的不是交易当月的汇率时，视为「替代日期汇率」。
  const FX = {
    USD: { '2026-10-01': 7.11, '2026-11-01': 7.12, '2026-12-01': 7.13 },
    JPY: { '2026-10-01': 0.0491, '2026-11-01': 0.0492, '2026-12-01': 0.0493 },
  };
  function toCNY(m, cur, date) {
    if (cur === 'CNY') return { value: m, rate: 1, rateDate: date, fallback: false };
    const dates = Object.keys(FX[cur]).sort();
    let use = dates[0];
    for (const x of dates) if (x <= date) use = x;
    const rate = FX[cur][use];
    return { value: Math.round(major(m, cur) * rate * 100), rate, rateDate: use, fallback: monthOf(use) !== monthOf(date) };
  }

  // ───────────────────────── 日期 ─────────────────────────
  const pd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const iso = (dt) => dt.toISOString().slice(0, 10);
  const addDays = (s, n) => { const x = pd(s); x.setUTCDate(x.getUTCDate() + n); return iso(x); };
  const diffDays = (a, b) => Math.round((pd(a) - pd(b)) / 86400000); // a − b
  function addMonthsAnchored(s, n, anchorDay) {
    const x = pd(s);
    const y = x.getUTCFullYear(), m = x.getUTCMonth() + n;
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return iso(new Date(Date.UTC(y, m, Math.min(anchorDay, last))));
  }
  const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const weekday = (s) => WEEK[pd(s).getUTCDay()];
  const formatDate = (s) => { const x = pd(s); return `${x.getUTCMonth() + 1}月${x.getUTCDate()}日`; };
  const monthOf = (s) => s.slice(0, 7);

  const CYCLE_LABEL = { day: '天', week: '周', month: '月', year: '年' };
  function nextDue(sub, due) {
    const { unit, every } = sub.cycle;
    if (unit === 'day') return addDays(due, every);
    if (unit === 'week') return addDays(due, 7 * every);
    if (unit === 'month') return addMonthsAnchored(due, every, sub.anchorDay);
    return addMonthsAnchored(due, 12 * every, sub.anchorDay);
  }
  // 周期换算成「每月」系数
  function perMonthFactor(cycle) {
    const e = cycle.every;
    return { day: 365 / 12 / e, week: 52 / 12 / e, month: 1 / e, year: 1 / 12 / e }[cycle.unit];
  }

  // ───────────────────────── 工具 ─────────────────────────
  const clone = (x) => JSON.parse(JSON.stringify(x));
  class RuleError extends Error {}
  const rule = (msg) => { throw new RuleError(msg); };
  const newId = (s, p) => `${p}${++s.nextId}`;
  const byId = (list, id) => list.find((x) => x.id === id);
  const PLATFORM_LABEL = { alipay: '支付宝', wechat: '微信', ai: 'AI 助手', manual: '手动', 'subscription-auto': '订阅自动记账' };
  const KIND_LABEL = { expense: '支出', income: '收入', transfer: '转账', refund: '退款', adjustment: '余额调整' };
  const HISTORY_START = '2026-10-01';

  function merchantFor(s, name) {
    if (!name) return null;
    const n = name.toLowerCase();
    return s.merchants.find((m) => m.name === name || m.aliases.some((a) => n.includes(a.toLowerCase()))) || null;
  }
  function categoryFor(s, merchantId) {
    if (!merchantId) return null;
    const learned = s.rules.find((r) => r.merchantId === merchantId);
    if (learned) return learned.categoryId;
    const m = byId(s.merchants, merchantId);
    return m ? m.categoryId : null;
  }
  function categoryPath(s, id) {
    const c = byId(s.categories, id);
    if (!c) return '未分类';
    const p = c.parent ? byId(s.categories, c.parent) : null;
    return p ? `${p.name} / ${c.name}` : c.name;
  }

  // ───────────────────────── 状态 ─────────────────────────
  function baseState(today) {
    return {
      today, nextId: 0,
      accounts: [], categories: clone(CATEGORIES), merchants: [], rules: [],
      payMethodMap: {}, transactions: [], drafts: [], batches: [],
      subscriptions: [], periods: [], priceChanges: [],
      settings: { theme: 'system', reduceMotion: false },
      lastResult: null,
    };
  }
  // 首次部署：只有分类，没有账户、订阅和交易
  function createEmptyState(today = '2026-12-05') { return baseState(today); }

  // ───────────────────────── 动作 ─────────────────────────
  function reduce(state, action) {
    const s = clone(state);
    let out;
    try {
      const h = HANDLERS[action.type] || rule(`未知操作：${action.type}`);
      out = h(s, resolveFind(s, action));
      settle(s);
    } catch (e) {
      if (!(e instanceof RuleError)) throw e;
      return { ...clone(state), lastResult: { ok: false, action: action.type, message: e.message } };
    }
    const r = typeof out === 'object' && out ? out : { ok: true, message: out || '已完成' };
    s.lastResult = { ok: r.ok !== false, action: action.type, message: r.message };
    return s;
  }

  // 演练脚本里用 find 按内容定位草稿、交易、批次，避免写死 id
  function resolveFind(s, a) {
    if (!a.find) return a;
    const f = a.find, b = { ...a };
    const match = (p) => (!f.merchant || (p.merchantName || '').includes(f.merchant)) && (!f.date || p.date === f.date) && (f.amount == null || p.amount === f.amount);
    if (f.draft) {
      const d = s.drafts.find((x) => x.status === 'pending' && (f.draft === 'proposal' ? x.kind === 'modify' || x.kind === 'delete' : x.kind === 'transaction' && match(x.payload)));
      b.draftId = d ? d.id : rule('演练要找的草稿不在草稿箱里（可能已被处理），请先重置');
    }
    if (f.tx) {
      const t = s.transactions.find((x) => match(x));
      b.id = b.targetId = t ? t.id : rule('演练要找的交易不存在，请先重置');
    }
    if (f.batch === 'latest') {
      const bt = [...s.batches].reverse().find((x) => x.status === 'active' && x.draftIds.length);
      b.batchId = bt ? bt.id : rule('没有可撤销的导入批次');
    }
    if (f.period) {
      const sub = s.subscriptions.find((x) => x.name.includes(f.period.subscription)) || rule('找不到这个订阅');
      const p = s.periods.find((x) => x.subscriptionId === sub.id && x.due === f.period.due);
      b.periodId = p ? p.id : rule('找不到这一期扣费');
      b.subscriptionId = sub.id;
    }
    if (f.subscription) {
      const sub = s.subscriptions.find((x) => x.name.includes(f.subscription)) || rule('找不到这个订阅');
      b.subscriptionId = sub.id;
    }
    return b;
  }

  const HANDLERS = {
    // 记一笔：支出 / 收入 / 转账（含跨币种）
    addTransaction(s, { tx }) {
      const acc = byId(s.accounts, tx.accountId) || rule('请选择账户');
      if (acc.archived) rule(`「${acc.name}」已归档，不能再记账`);
      if (!(tx.amount > 0)) rule('金额要大于 0');
      const t = { id: newId(s, 't'), kind: tx.kind, date: tx.date || s.today, amount: tx.amount, currency: acc.currency, accountId: acc.id, source: 'manual', version: 1, createdOn: s.today, updatedOn: s.today, note: tx.note || '' };
      if (tx.original) t.original = tx.original;
      if (tx.kind === 'transfer') {
        const to = byId(s.accounts, tx.toAccountId) || rule('请选择转入账户');
        if (to.id === acc.id) rule('转出和转入不能是同一个账户');
        if (to.currency !== acc.currency && !(tx.toAmount > 0)) rule(`跨币种转账要填写到账金额（${CURRENCIES[to.currency].label}）`);
        Object.assign(t, { toAccountId: to.id, toAmount: tx.toAmount || tx.amount, toCurrency: to.currency, merchantName: '' });
      } else {
        const m = merchantFor(s, tx.merchantName);
        Object.assign(t, { merchantId: m ? m.id : null, merchantName: m ? m.name : tx.merchantName || '', categoryId: tx.categoryId || categoryFor(s, m && m.id) });
      }
      s.transactions.push(t);
      return `已记一笔${KIND_LABEL[t.kind]}：${t.merchantName || accountName(s, t.toAccountId)} ${formatMoney(t.amount, t.currency)}`;
    },

    editTransaction(s, { id, changes }) {
      const t = byId(s.transactions, id) || rule('交易不存在');
      Object.assign(t, changes);
      t.version += 1; t.updatedOn = s.today;
      return `已修改：${t.merchantName || KIND_LABEL[t.kind]}（第 ${t.version} 版）`;
    },

    deleteTransaction(s, { id }) {
      const t = byId(s.transactions, id) || rule('交易不存在');
      removeTx(s, t.id);
      return `已删除：${t.merchantName || KIND_LABEL[t.kind]} ${formatMoney(t.amount, t.currency)}`;
    },

    // 导入支付宝 / 微信账单 → 全部进草稿箱
    importBill(s, { file }) {
      const f = typeof file === 'string' ? SAMPLE_FILES[file] : file;
      const b = { id: newId(s, 'b'), platform: f.platform, fileName: f.fileName, importedOn: s.today, status: 'active', rowCount: f.rows.length, draftIds: [], skipped: { closed: 0, duplicate: 0 } };
      for (const row of f.rows) {
        // 交易关闭（包括「支出 + 交易关闭」）一律跳过：钱没有真正付出
        if (row.status === '交易关闭') { b.skipped.closed++; continue; }
        // 平台交易单号已在账本或草稿里：硬去重
        if (platformTxExists(s, f.platform, row.platformTxId)) { b.skipped.duplicate++; continue; }
        const kind = /退款/.test(row.status) ? 'refund' : row.direction === '收入' ? 'income' : row.direction === '不计收支' ? 'transfer' : 'expense';
        const payload = {
          kind, date: row.time.slice(0, 10), time: row.time.slice(11, 16), amount: minor(row.amount), currency: 'CNY',
          accountId: s.payMethodMap[`${f.platform}|${row.payMethod}`] || null,
          merchantName: row.counterparty, note: row.goods || '',
          platform: f.platform, platformTxId: row.platformTxId, merchantOrderId: row.merchantOrderId || null,
          payMethodRaw: row.payMethod, statusRaw: row.status, raw: row,
        };
        b.draftIds.push(addTxDraft(s, payload, f.platform, b.id, row.refundOfPlatformTxId).id);
      }
      s.batches.push(b);
      const sk = [b.skipped.closed && `${b.skipped.closed} 笔交易关闭`, b.skipped.duplicate && `${b.skipped.duplicate} 笔已导入过`].filter(Boolean).join('、');
      return `已导入「${f.fileName}」：${b.draftIds.length} 条进入草稿箱${sk ? `，跳过 ${sk}` : ''}`;
    },

    // 把账单里的付款方式对应到账户，并记住
    mapPayMethod(s, { platform, payMethod, accountId }) {
      const acc = byId(s.accounts, accountId) || rule('请选择账户');
      s.payMethodMap[`${platform}|${payMethod}`] = acc.id;
      let n = 0;
      for (const d of s.drafts) if (d.status === 'pending' && d.payload.platform === platform && d.payload.payMethodRaw === payMethod) { d.payload.accountId = acc.id; delete d.flags.unmappedPayMethod; n++; }
      return `已记住：${PLATFORM_LABEL[platform]}「${payMethod}」→ ${acc.name}，${n} 条草稿已更新`;
    },

    confirmDraft(s, { draftId, edits }) {
      const d = pending(s, draftId);
      if (d.kind === 'modify' || d.kind === 'delete') return confirmProposal(s, d);
      if (d.kind === 'subscription') {
        const sub = createSubscription(s, { ...d.payload, ...(edits || {}) });
        d.status = 'confirmed'; d.resultId = sub.id;
        return `已添加订阅：${sub.name}，下次扣费 ${formatDate(firstDueFrom(sub, s.today))}`;
      }
      return confirmTxDraft(s, d, edits || {});
    },

    // 批量确认「没有待处理问题」的交易草稿；修改 / 删除提议和订阅草稿必须单独确认
    confirmAllClean(s) {
      let ok = 0, left = 0;
      for (const d of s.drafts.filter((x) => x.status === 'pending')) {
        if (d.kind !== 'transaction' || blockers(d).length) { left++; continue; }
        confirmTxDraft(s, d, {}); ok++;
      }
      if (!ok) rule('没有可以直接确认的草稿：剩下的每条都有问题要先处理');
      return `批量确认 ${ok} 条${left ? `；${left} 条有问题要单独处理，仍在草稿箱` : ''}`;
    },

    discardDraft(s, { draftId }) {
      const d = pending(s, draftId);
      d.status = 'discarded';
      return `已丢弃：${draftTitle(s, d)}`;
    },

    // 疑似重复：两条都保留，或丢弃这条
    resolveDuplicate(s, { draftId, decision }) {
      const d = pending(s, draftId);
      if (!d.flags.suspectedDuplicateOf) rule('这条草稿没有疑似重复');
      if (decision === 'discard') { d.status = 'discarded'; return `已丢弃重复的一条：${draftTitle(s, d)}`; }
      d.flags.duplicateResolved = true;
      return `已标记两条都保留：${draftTitle(s, d)}`;
    },

    aiSubmitTransaction(s, { tx }) {
      const d = addTxDraft(s, { currency: 'CNY', note: '', ...tx }, 'ai', null, null);
      return `AI 助手提交了一条草稿：${draftTitle(s, d)}`;
    },

    aiSubmitSubscription(s, { sub }) {
      const d = { id: newId(s, 'd'), kind: 'subscription', source: 'ai', batchId: null, status: 'pending', createdOn: s.today, flags: {}, payload: sub };
      s.drafts.push(d);
      return `AI 助手提交了一条订阅草稿：${sub.name}`;
    },

    aiProposeModify(s, { targetId, changes, reason }) {
      const t = byId(s.transactions, targetId) || rule('要修改的交易不存在');
      const before = {}; for (const k of Object.keys(changes)) before[k] = t[k];
      s.drafts.push({ id: newId(s, 'd'), kind: 'modify', source: 'ai', batchId: null, status: 'pending', createdOn: s.today, flags: {}, payload: { targetId, targetVersion: t.version, before, after: changes, reason: reason || '' } });
      return `AI 助手提议修改：${t.merchantName} ${formatDate(t.date)}`;
    },

    aiProposeDelete(s, { targetId, reason }) {
      const t = byId(s.transactions, targetId) || rule('要删除的交易不存在');
      s.drafts.push({ id: newId(s, 'd'), kind: 'delete', source: 'ai', batchId: null, status: 'pending', createdOn: s.today, flags: {}, payload: { targetId, targetVersion: t.version, before: pick(t), reason: reason || '' } });
      return `AI 助手提议删除：${t.merchantName} ${formatDate(t.date)}`;
    },

    // 冲突后按原记录的最新内容重新生成提议
    refreshProposal(s, { draftId }) {
      const d = pending(s, draftId);
      const t = byId(s.transactions, d.payload.targetId) || rule('原记录已被删除，只能丢弃这条提议');
      d.payload.targetVersion = t.version;
      for (const k of Object.keys(d.payload.before)) d.payload.before[k] = t[k];
      delete d.flags.conflict;
      return '已按原记录的最新内容更新对比，请重新确认';
    },

    // 撤销导入：只删「本批新建、入账后没改过」的交易，改过的保留；未处理的草稿丢弃
    undoBatch(s, { batchId }) {
      const b = byId(s.batches, batchId) || rule('批次不存在');
      if (b.status !== 'active') rule('这个批次已经撤销过了');
      const mine = s.transactions.filter((t) => t.batchId === b.id);
      const kept = mine.filter((t) => t.version > 1);
      for (const t of mine) if (t.version === 1) removeTx(s, t.id);
      let dropped = 0;
      for (const d of s.drafts) if (d.batchId === b.id && d.status === 'pending') { d.status = 'discarded'; dropped++; }
      Object.assign(b, { status: 'undone', undoneOn: s.today, keptTxIds: kept.map((t) => t.id) });
      return `已撤销「${b.fileName}」：删除 ${mine.length - kept.length} 笔交易、丢弃 ${dropped} 条草稿${kept.length ? `；${kept.length} 笔入账后被你改过，已保留` : ''}`;
    },

    advanceDays(s, { days }) {
      s.today = addDays(s.today, days);
      return `时间快进到 ${formatDate(s.today)} ${weekday(s.today)}`;
    },

    addSubscription(s, { sub }) {
      const x = createSubscription(s, sub);
      return `已添加订阅：${x.name}`;
    },

    // active 生效 / no-renew 不续费（当前周期后不再扣）/ cancelled 已退订
    setSubscriptionStatus(s, { subscriptionId, status }) {
      const sub = byId(s.subscriptions, subscriptionId) || rule('订阅不存在');
      sub.status = status;
      if (status === 'active') delete sub.endsOn;
      if (status === 'no-renew') sub.endsOn = firstDueFrom(sub, s.today);
      if (status !== 'active') s.periods = s.periods.filter((p) => !(p.subscriptionId === sub.id && p.state === 'scheduled' && p.due >= s.today));
      return `${sub.name}：${{ active: '已恢复扣费', 'no-renew': '已标记不续费', cancelled: '已标记退订' }[status]}`;
    },

    skipPeriod(s, { periodId }) {
      const p = byId(s.periods, periodId) || rule('找不到这一期');
      if (p.state !== 'scheduled') rule('只有还没对上的一期可以跳过');
      p.state = 'skipped';
      return `已跳过 ${subName(s, p.subscriptionId)} ${formatDate(p.due)} 这一期`;
    },

    linkPeriod(s, { periodId, txId }) {
      const p = byId(s.periods, periodId) || rule('找不到这一期');
      const t = byId(s.transactions, txId) || rule('交易不存在');
      if (s.periods.some((x) => x.matchedTxId === t.id)) rule('这笔交易已关联到别的扣费');
      matchPeriod(s, p, t, 'manual');
      return `已手动关联：${subName(s, p.subscriptionId)} ${formatDate(p.due)} ↔ ${t.merchantName} ${formatMoney(t.amount)}`;
    },

    updatePriceFromActual(s, { subscriptionId }) {
      const sub = byId(s.subscriptions, subscriptionId) || rule('订阅不存在');
      const pc = [...s.priceChanges].reverse().find((x) => x.subscriptionId === sub.id && !x.applied) || rule('这个订阅最近没有金额变化');
      if (sub.currency !== 'CNY') rule('外币订阅请手动修改价格');
      const from = sub.amount; sub.amount = pc.to; pc.applied = true;
      for (const p of s.periods) if (p.subscriptionId === sub.id && p.state === 'scheduled' && p.due >= s.today && !p.trial) p.expected = pc.to;
      return `${sub.name} 价格已从 ${formatMoney(from)} 更新为 ${formatMoney(pc.to)}`;
    },

    // 余额校准：按实际余额算差额，单独记一笔「余额调整」
    calibrateBalance(s, { accountId, actual }) {
      const acc = byId(s.accounts, accountId) || rule('账户不存在');
      const diff = actual - balanceOf(s, acc.id);
      if (!diff) return `${acc.name} 余额与实际一致，无需调整`;
      s.transactions.push({ id: newId(s, 't'), kind: 'adjustment', date: s.today, amount: diff, currency: acc.currency, accountId: acc.id, merchantName: '余额调整', source: 'manual', version: 1, createdOn: s.today, updatedOn: s.today, note: `校准为 ${formatMoney(actual, acc.currency)}` });
      acc.lastCalibratedOn = s.today;
      return `已校准 ${acc.name}：记一笔余额调整 ${formatMoney(diff, acc.currency, { sign: true })}`;
    },

    archiveAccount(s, { accountId }) {
      const acc = byId(s.accounts, accountId) || rule('账户不存在');
      const n = s.drafts.filter((d) => d.status === 'pending' && d.payload && d.payload.accountId === acc.id).length;
      if (n) rule(`还有 ${n} 条草稿用到「${acc.name}」，先处理完再归档`);
      acc.archived = true;
      const bal = balanceOf(s, acc.id);
      return `已归档「${acc.name}」，历史记录保留${bal ? `（当前余额 ${formatMoney(bal, acc.currency)}，建议先校准为 0）` : ''}`;
    },

    unarchiveAccount(s, { accountId }) {
      const acc = byId(s.accounts, accountId) || rule('账户不存在');
      acc.archived = false;
      return `已恢复「${acc.name}」`;
    },

    addAccount(s, { account }) {
      const a = { id: newId(s, 'a'), archived: false, noBillImport: false, currency: 'CNY', openingBalance: 0, openingDate: s.today, ...account };
      s.accounts.push(a);
      return `已添加账户：${a.name}`;
    },

    setSettings(s, { settings }) {
      Object.assign(s.settings, settings);
      return '设置已保存';
    },
  };

  // ───────────────────────── 草稿规则 ─────────────────────────
  function addTxDraft(s, payload, source, batchId, refundOfPlatformTxId) {
    const m = merchantFor(s, payload.merchantName);
    payload.merchantId = m ? m.id : null;
    if (m) payload.merchantName = payload.kind === 'refund' ? `${m.name} 退款` : m.name;
    payload.categoryId = payload.categoryId || categoryFor(s, payload.merchantId);
    const flags = {};
    if (!payload.accountId) flags.unmappedPayMethod = payload.payMethodRaw || '未知';
    if (!m && payload.kind !== 'transfer') flags.unknownMerchant = payload.merchantName;
    if (payload.kind === 'refund') {
      const orig = s.transactions.find((t) => t.kind === 'expense' && t.platform === payload.platform && t.platformTxId && (t.platformTxId === refundOfPlatformTxId || (payload.platformTxId || '').startsWith(t.platformTxId)));
      if (orig) flags.refundCandidate = orig.id; else flags.refundUnlinked = true;
    }
    if (payload.kind === 'expense') {
      const dup = s.transactions.find((t) => t.kind === 'expense' && t.date === payload.date && t.amount === payload.amount && (t.merchantId === payload.merchantId || t.source === 'manual'));
      if (dup) flags.suspectedDuplicateOf = dup.id;
    }
    const d = { id: newId(s, 'd'), kind: 'transaction', source, batchId, status: 'pending', createdOn: s.today, flags, payload };
    s.drafts.push(d);
    return d;
  }

  // 不处理就不能确认的问题
  function blockers(d) {
    const f = d.flags, out = [];
    if (f.unmappedPayMethod) out.push(`付款方式「${f.unmappedPayMethod}」还没对应到账户`);
    if (f.suspectedDuplicateOf && !f.duplicateResolved) out.push('疑似重复：先选「两条都保留」或「丢弃这条」');
    if (f.unknownMerchant && !d.payload.categoryId) out.push('未知商户：先选一个分类');
    if (f.conflict) out.push('原记录已变化：先按最新内容重新生成对比');
    return out;
  }

  function confirmTxDraft(s, d, edits) {
    const p = { ...d.payload, ...edits };
    const preview = { ...d, payload: p };
    const b = blockers(preview);
    if (b.length) rule(b[0]);
    if (!p.merchantId && p.merchantName) {
      const m = { id: newId(s, 'm'), name: p.merchantName, aliases: [p.merchantName], categoryId: p.categoryId };
      s.merchants.push(m); p.merchantId = m.id;
    }
    let learned = '';
    if (edits.categoryId && p.merchantId && edits.categoryId !== d.payload.categoryId) {
      s.rules = s.rules.filter((r) => r.merchantId !== p.merchantId);
      s.rules.push({ merchantId: p.merchantId, categoryId: edits.categoryId, learnedOn: s.today });
      learned = `，并记住「${p.merchantName}」以后归为「${categoryPath(s, edits.categoryId)}」`;
    }
    const t = {
      id: newId(s, 't'), kind: p.kind, date: p.date, time: p.time, amount: p.amount, currency: p.currency, accountId: p.accountId,
      merchantId: p.merchantId, merchantName: p.merchantName, categoryId: p.categoryId, note: p.note,
      source: d.source, batchId: d.batchId, platform: p.platform || null, platformTxId: p.platformTxId || null,
      refundOf: p.kind === 'refund' ? (edits.refundOf !== undefined ? edits.refundOf : d.flags.refundCandidate || null) : null,
      version: 1, createdOn: s.today, updatedOn: s.today, draftId: d.id,
    };
    s.transactions.push(t);
    d.status = 'confirmed'; d.resultId = t.id;
    const ref = t.refundOf ? `，已关联 ${formatDate(byId(s.transactions, t.refundOf).date)} 的原支出` : '';
    return `已入账：${t.merchantName} ${formatMoney(t.kind === 'expense' ? -t.amount : t.amount, t.currency, { sign: true })}${ref}${learned}`;
  }

  function confirmProposal(s, d) {
    const t = byId(s.transactions, d.payload.targetId);
    if (!t) { d.flags.conflict = { deleted: true }; return { ok: false, message: '原记录已被删除，这条提议无法执行，只能丢弃' }; }
    if (t.version !== d.payload.targetVersion) {
      d.flags.conflict = { currentVersion: t.version };
      return { ok: false, message: `原记录在 AI 提议之后被改过（第 ${d.payload.targetVersion} 版 → 第 ${t.version} 版），提议已标为冲突，请对照最新内容重新确认或丢弃` };
    }
    d.status = 'confirmed';
    if (d.kind === 'delete') { removeTx(s, t.id); return `已按提议删除：${t.merchantName} ${formatDate(t.date)}`; }
    Object.assign(t, d.payload.after); t.version += 1; t.updatedOn = s.today;
    return `已按提议修改：${t.merchantName} ${formatDate(t.date)}（第 ${t.version} 版）`;
  }

  function pending(s, id) {
    const d = byId(s.drafts, id) || rule('草稿不存在');
    if (d.status !== 'pending') rule('这条草稿已经处理过了');
    return d;
  }
  function platformTxExists(s, platform, txId) {
    if (!txId) return false;
    return s.transactions.some((t) => t.platform === platform && t.platformTxId === txId) || s.drafts.some((d) => d.status !== 'discarded' && d.payload && d.payload.platform === platform && d.payload.platformTxId === txId);
  }
  function removeTx(s, id) {
    s.transactions = s.transactions.filter((t) => t.id !== id);
    for (const p of s.periods) if (p.matchedTxId === id) { p.state = 'scheduled'; delete p.matchedTxId; delete p.actual; delete p.matchedBy; }
  }
  const pick = (t) => ({ date: t.date, amount: t.amount, merchantName: t.merchantName, categoryId: t.categoryId, accountId: t.accountId, note: t.note });
  function draftTitle(s, d) {
    if (d.kind === 'subscription') return `订阅 ${d.payload.name}`;
    if (d.kind === 'modify' || d.kind === 'delete') { const t = byId(s.transactions, d.payload.targetId); return `${d.kind === 'modify' ? '修改' : '删除'} ${t ? t.merchantName : '已删除的记录'}`; }
    return `${d.payload.merchantName} ${formatMoney(d.payload.amount, d.payload.currency)}`;
  }

  // ───────────────────────── 订阅规则 ─────────────────────────
  function createSubscription(s, x) {
    const start = x.startDate || s.today;
    const sub = {
      id: newId(s, 's'), name: x.name, icon: x.icon || '', amount: x.amount, currency: x.currency || 'CNY', accountId: x.accountId,
      cycle: x.cycle || { unit: 'month', every: 1 }, startDate: start, anchorDay: x.anchorDay || Number(start.slice(8, 10)),
      trialEnd: x.trialEnd || null, trialAmount: x.trialAmount || 0, status: 'active', keywords: x.keywords || [x.name], categoryId: x.categoryId || null,
      tolerancePct: x.tolerancePct ?? 7.5, earlyDays: x.earlyDays ?? 2, graceDays: x.graceDays ?? 3, lateDays: x.lateDays ?? 7, remindDays: x.remindDays ?? 1,
    };
    s.subscriptions.push(sub);
    return sub;
  }
  function firstDueFrom(sub, from) {
    let due = sub.startDate;
    while (due < from) due = nextDue(sub, due);
    return due;
  }
  function expectedFor(sub, due) {
    const trial = sub.trialEnd && due < sub.trialEnd;
    return { amount: trial ? sub.trialAmount : sub.amount, trial };
  }

  // 每次动作之后：生成各期扣费、对「无账单导入」账户自动记账、自动匹配交易
  function settle(s) {
    const horizon = addDays(s.today, 90);
    for (const sub of s.subscriptions) {
      if (sub.status === 'cancelled') continue;
      for (let due = sub.startDate; due <= horizon; due = nextDue(sub, due)) {
        if (due < HISTORY_START) continue;
        if (sub.endsOn && due >= sub.endsOn) break; // 不续费：服务到期日起不再生成扣费
        const id = `${sub.id}@${due}`;
        if (byId(s.periods, id)) continue;
        const e = expectedFor(sub, due);
        s.periods.push({ id, subscriptionId: sub.id, due, expected: e.amount, currency: sub.currency, trial: e.trial, state: e.trial && !e.amount ? 'trial' : 'scheduled' });
      }
    }
    for (const p of s.periods) {
      if (p.state !== 'scheduled' || p.due > s.today) continue;
      const sub = byId(s.subscriptions, p.subscriptionId);
      const acc = byId(s.accounts, sub.accountId);
      if (acc && acc.noBillImport) {
        const conv = toCNY(p.expected, p.currency, p.due);
        const t = { id: newId(s, 't'), kind: 'expense', date: p.due, amount: conv.value, currency: 'CNY', accountId: acc.id, merchantName: sub.name, categoryId: sub.categoryId, note: '订阅到期自动记账', source: 'subscription-auto', version: 1, createdOn: s.today, updatedOn: s.today };
        if (p.currency !== 'CNY') t.original = { amount: p.expected, currency: p.currency };
        s.transactions.push(t);
        matchPeriod(s, p, t, 'auto-post');
      }
    }
    const used = new Set(s.periods.filter((p) => p.matchedTxId).map((p) => p.matchedTxId));
    for (const p of s.periods.filter((x) => x.state === 'scheduled').sort((a, b) => (a.due < b.due ? -1 : 1))) {
      const sub = byId(s.subscriptions, p.subscriptionId);
      const from = addDays(p.due, -sub.earlyDays), to = addDays(p.due, sub.graceDays + sub.lateDays);
      const cands = s.transactions.filter((t) => t.kind === 'expense' && !used.has(t.id) && t.accountId === sub.accountId && t.date >= from && t.date <= to && sub.keywords.some((k) => `${t.merchantName} ${t.note || ''}`.toLowerCase().includes(k.toLowerCase())));
      if (!cands.length) continue;
      cands.sort((a, b) => Math.abs(diffDays(a.date, p.due)) - Math.abs(diffDays(b.date, p.due)));
      matchPeriod(s, p, cands[0], 'auto');
      used.add(cands[0].id);
    }
  }

  function matchPeriod(s, p, t, by) {
    const exp = toCNY(p.expected, p.currency, p.due).value;
    Object.assign(p, { state: 'paid', matchedTxId: t.id, actual: t.amount, matchedBy: by });
    const sub = byId(s.subscriptions, p.subscriptionId);
    if (exp && Math.abs(t.amount - exp) / exp * 100 > sub.tolerancePct) {
      s.priceChanges.push({ subscriptionId: sub.id, periodId: p.id, from: exp, to: t.amount, on: t.date, applied: false });
    }
  }

  // ───────────────────────── 选择器（只读） ─────────────────────────
  const accountName = (s, id) => { const a = byId(s.accounts, id); return a ? a.name : '未对应账户'; };
  const subName = (s, id) => { const x = byId(s.subscriptions, id); return x ? x.name : ''; };

  function periodView(s, p) {
    const sub = byId(s.subscriptions, p.subscriptionId);
    const exp = toCNY(p.expected, p.currency, p.due);
    const v = { ...p, subscription: sub, name: sub.name, icon: sub.icon, accountName: accountName(s, sub.accountId), expectedCNY: exp.value, fxFallback: exp.fallback, dateLabel: formatDate(p.due), weekday: weekday(p.due) };
    const days = diffDays(p.due, s.today);
    const converts = sub.trialEnd && p.due === firstDueFrom(sub, sub.trialEnd);
    if (p.state === 'trial') return { ...v, status: 'trial', label: '试用中', tone: 'neutral' };
    if (p.state === 'skipped') return { ...v, status: 'skipped', label: '已跳过', tone: 'neutral' };
    if (p.state === 'paid') {
      const changed = s.priceChanges.find((x) => x.periodId === p.id);
      if (changed) return { ...v, status: 'changed', label: `金额变化 ${formatMoney(changed.from)} → ${formatMoney(changed.to)}`, tone: 'warning', priceChange: changed };
      return { ...v, status: 'matched', label: p.matchedBy === 'auto-post' ? '已自动记账' : p.matchedBy === 'manual' ? '已手动关联' : '已对上', tone: 'success' };
    }
    if (days > 0) return { ...v, status: 'upcoming', label: days === 1 ? '明天扣费' : converts ? `${days} 天后试用转正` : `${days} 天后`, tone: days <= sub.remindDays || converts ? 'accent' : 'neutral', daysUntil: days, convertsFromTrial: !!converts };
    if (days === 0) return { ...v, status: 'due', label: '今天扣费', tone: 'accent', daysUntil: 0 };
    const late = -days;
    if (late <= sub.graceDays) return { ...v, status: 'grace', label: `宽限期中，已过 ${late} 天`, tone: 'warning', daysLate: late };
    return { ...v, status: 'missed', label: `可能漏扣，已过 ${late} 天`, tone: 'danger', daysLate: late };
  }

  const activeSubs = (s) => s.subscriptions.filter((x) => x.status !== 'cancelled');
  const select = {
    today: (s) => ({ date: s.today, label: `${formatDate(s.today)} ${weekday(s.today)}` }),
    accountName, categoryPath,
    accounts: (s, opts = {}) => s.accounts.filter((a) => opts.includeArchived || !a.archived).map((a) => ({ ...a, balance: balanceOf(s, a.id) })),
    netWorth: (s) => s.accounts.reduce((sum, a) => sum + toCNY(balanceOf(s, a.id), a.currency, s.today).value, 0),

    // 即将扣费（默认未来 30 天）
    upcoming: (s, days = 30) => s.periods.filter((p) => p.state === 'scheduled' && p.due >= s.today && p.due <= addDays(s.today, days)).sort((a, b) => (a.due < b.due ? -1 : 1)).map((p) => periodView(s, p)),
    upcomingTotal: (s, days = 30) => select.upcoming(s, days).reduce((n, v) => n + v.expectedCNY, 0),
    // 最近已到期的各期（含已对上、金额变化、宽限、漏扣、跳过）
    recentChecks: (s, days = 40) => s.periods.filter((p) => p.state !== 'trial' && p.due < s.today && p.due >= addDays(s.today, -days)).sort((a, b) => (a.due > b.due ? -1 : 1)).map((p) => periodView(s, p)),
    // 需要处理：宽限期、可能漏扣、未处理的金额变化、7 天内试用转正
    attention: (s) => {
      const out = select.recentChecks(s, 60).filter((v) => v.status === 'grace' || v.status === 'missed' || (v.status === 'changed' && !v.priceChange.applied));
      return out.concat(select.upcoming(s, 7).filter((v) => v.convertsFromTrial));
    },

    subscriptions: (s) => activeSubs(s).map((x) => {
      const monthly = Math.round(toCNY(x.amount, x.currency, s.today).value * perMonthFactor(x.cycle));
      const next = s.periods.filter((p) => p.subscriptionId === x.id && p.state === 'scheduled' && p.due >= s.today).sort((a, b) => (a.due < b.due ? -1 : 1))[0];
      return { ...x, accountName: accountName(s, x.accountId), cycleLabel: `每${x.cycle.every > 1 ? x.cycle.every : ''}${CYCLE_LABEL[x.cycle.unit]}`, priceLabel: formatMoney(x.amount, x.currency), monthlyCNY: monthly, yearlyCNY: monthly * 12, next: next ? periodView(s, next) : null, statusLabel: { active: '扣费中', 'no-renew': '不续费', cancelled: '已退订' }[x.status] };
    }),
    subscriptionCosts: (s) => { const list = select.subscriptions(s).filter((x) => x.status === 'active'); const m = list.reduce((n, x) => n + x.monthlyCNY, 0); return { count: list.length, monthlyCNY: m, yearlyCNY: m * 12 }; },
    subscriptionDetail: (s, id) => {
      const x = select.subscriptions(s).find((y) => y.id === id) || null;
      if (!x) return null;
      return { ...x, periods: s.periods.filter((p) => p.subscriptionId === id).sort((a, b) => (a.due > b.due ? -1 : 1)).map((p) => periodView(s, p)), priceChanges: s.priceChanges.filter((c) => c.subscriptionId === id) };
    },

    drafts: (s, filter = 'all') => s.drafts.filter((d) => d.status === 'pending').filter((d) => {
      if (filter === 'all') return true;
      if (filter === 'problems') return blockers(d).length > 0 || d.kind !== 'transaction';
      if (filter === 'ai') return d.source === 'ai';
      if (filter === 'import') return d.source === 'alipay' || d.source === 'wechat';
      return d.flags[filter];
    }).map((d) => ({ ...d, title: draftTitle(s, d), sourceLabel: PLATFORM_LABEL[d.source], blockers: blockers(d), accountName: d.payload.accountId ? accountName(s, d.payload.accountId) : null, categoryLabel: d.payload.categoryId ? categoryPath(s, d.payload.categoryId) : null, target: d.payload.targetId ? byId(s.transactions, d.payload.targetId) || null : null })),
    draftSummary: (s) => {
      const p = s.drafts.filter((d) => d.status === 'pending');
      const c = (fn) => p.filter(fn).length;
      return { total: p.length, alipay: c((d) => d.source === 'alipay'), wechat: c((d) => d.source === 'wechat'), ai: c((d) => d.source === 'ai'), suspectedDuplicate: c((d) => d.flags.suspectedDuplicateOf && !d.flags.duplicateResolved), refund: c((d) => d.flags.refundCandidate || d.flags.refundUnlinked), unknownMerchant: c((d) => d.flags.unknownMerchant), unmapped: c((d) => d.flags.unmappedPayMethod), proposals: c((d) => d.kind === 'modify' || d.kind === 'delete'), conflicts: c((d) => d.flags.conflict), clean: c((d) => d.kind === 'transaction' && !blockers(d).length) };
    },
    unmappedPayMethods: (s) => [...new Set(s.drafts.filter((d) => d.status === 'pending' && d.flags.unmappedPayMethod).map((d) => `${d.payload.platform}|${d.flags.unmappedPayMethod}`))].map((k) => { const [platform, payMethod] = k.split('|'); return { platform, platformLabel: PLATFORM_LABEL[platform], payMethod }; }),

    // 交易查询：关键词、日期、账户、分类、商户、金额范围（金额为最小单位）
    transactions: (s, q = {}) => s.transactions.filter((t) => (!q.keyword || `${t.merchantName} ${t.note}`.includes(q.keyword)) && (!q.from || t.date >= q.from) && (!q.to || t.date <= q.to) && (!q.accountId || t.accountId === q.accountId || t.toAccountId === q.accountId) && (!q.categoryId || t.categoryId === q.categoryId || (byId(s.categories, t.categoryId) || {}).parent === q.categoryId) && (!q.merchantId || t.merchantId === q.merchantId) && (q.min == null || Math.abs(t.amount) >= q.min) && (q.max == null || Math.abs(t.amount) <= q.max))
      .sort((a, b) => (a.date === b.date ? ((b.time || '') > (a.time || '') ? 1 : -1) : a.date < b.date ? 1 : -1))
      .map((t) => ({ ...t, kindLabel: KIND_LABEL[t.kind], sourceLabel: PLATFORM_LABEL[t.source] || PLATFORM_LABEL[t.platform], accountName: accountName(s, t.accountId), toAccountName: t.toAccountId ? accountName(s, t.toAccountId) : null, categoryLabel: categoryPath(s, t.categoryId), subscription: (() => { const p = s.periods.find((x) => x.matchedTxId === t.id); return p ? subName(s, p.subscriptionId) : null; })(), refundOfTx: t.refundOf ? byId(s.transactions, t.refundOf) || null : null })),

    // 月度统计：转账不算收支，退款冲减支出，余额调整单列；外币折算人民币
    monthSummary: (s, ym = monthOf(s.today)) => {
      const txs = s.transactions.filter((t) => monthOf(t.date) === ym);
      let expense = 0, refund = 0, income = 0, adjustment = 0, subscription = 0, fxFallback = false;
      const byCat = {};
      const subTx = new Set(s.periods.filter((p) => p.matchedTxId).map((p) => p.matchedTxId));
      for (const t of txs) {
        const c = toCNY(t.amount, t.currency, t.date); fxFallback = fxFallback || c.fallback;
        if (t.kind === 'expense') { expense += c.value; if (subTx.has(t.id)) subscription += c.value; const top = topCategory(s, t.categoryId); byCat[top] = (byCat[top] || 0) + c.value; }
        if (t.kind === 'refund') { refund += c.value; const o = t.refundOf && byId(s.transactions, t.refundOf); const top = topCategory(s, o ? o.categoryId : t.categoryId); byCat[top] = (byCat[top] || 0) - c.value; }
        if (t.kind === 'income') income += c.value;
        if (t.kind === 'adjustment') adjustment += c.value;
      }
      return { month: ym, expense: expense - refund, grossExpense: expense, refund, income, adjustment, subscription, fxFallback, byCategory: Object.entries(byCat).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value) };
    },
    monthTrend: (s, months = 6) => { const out = []; let d = `${monthOf(s.today)}-01`; for (let i = 0; i < months; i++) { out.unshift(select.monthSummary(s, monthOf(d))); d = addMonthsAnchored(d, -1, 1); } return out; },
    batches: (s) => [...s.batches].reverse().map((b) => ({ ...b, platformLabel: PLATFORM_LABEL[b.platform], confirmed: s.transactions.filter((t) => t.batchId === b.id).length, pending: s.drafts.filter((d) => d.batchId === b.id && d.status === 'pending').length })),
    categories: (s, kind) => s.categories.filter((c) => !kind || (c.kind || (byId(s.categories, c.parent) || {}).kind) === kind),
    merchants: (s) => s.merchants,
  };

  function balanceOf(s, accountId) {
    const a = byId(s.accounts, accountId);
    let b = a.openingBalance;
    for (const t of s.transactions) {
      if (t.accountId === accountId) b += t.kind === 'expense' || t.kind === 'transfer' ? -t.amount : t.amount; // income / refund / adjustment(有符号)
      if (t.toAccountId === accountId) b += t.toAmount;
    }
    return b;
  }
  function topCategory(s, id) { const c = byId(s.categories, id); if (!c) return '未分类'; return c.parent ? byId(s.categories, c.parent).name : c.name; }

  // ───────────────────────── 种子数据（合成） ─────────────────────────
  const CATEGORIES = [
    ['food', '餐饮', null, 'expense'], ['food-delivery', '外卖', 'food'], ['food-coffee', '咖啡茶饮', 'food'], ['food-grocery', '买菜', 'food'], ['food-dining', '正餐', 'food'],
    ['transport', '交通', null, 'expense'], ['transport-metro', '地铁公交', 'transport'], ['transport-taxi', '打车', 'transport'], ['transport-bike', '单车', 'transport'],
    ['shopping', '购物', null, 'expense'], ['shopping-online', '网购', 'shopping'], ['shopping-store', '便利店', 'shopping'], ['shopping-digital', '数码', 'shopping'], ['shopping-home', '家居', 'shopping'],
    ['housing', '居住', null, 'expense'], ['housing-rent', '房租', 'housing'], ['housing-utility', '水电燃气', 'housing'],
    ['digital', '数字订阅', null, 'expense'], ['digital-video', '影音会员', 'digital'], ['digital-cloud', '云服务与软件', 'digital'], ['digital-game', '游戏', 'digital'],
    ['insurance', '保险', null, 'expense'], ['insurance-health', '医疗险', 'insurance'],
    ['income', '收入', null, 'income'], ['income-salary', '工资', 'income'], ['income-gift', '红包', 'income'], ['income-other', '其他收入', 'income'],
  ].map(([id, name, parent, kind]) => ({ id, name, parent, kind: kind || null }));

  const MERCHANTS = [
    ['美团外卖', ['美团外卖', '美团'], 'food-delivery'], ['饿了么', ['饿了么'], 'food-delivery'], ['瑞幸咖啡', ['瑞幸', 'luckin'], 'food-coffee'], ['星巴克', ['星巴克', 'starbucks'], 'food-coffee'],
    ['盒马', ['盒马'], 'food-grocery'], ['上海地铁', ['上海地铁', 'metro大都会'], 'transport-metro'], ['滴滴出行', ['滴滴'], 'transport-taxi'],
    ['京东', ['京东'], 'shopping-online'], ['全家便利店', ['全家', 'familymart'], 'shopping-store'], ['国家电网', ['国家电网', '电费'], 'housing-utility'],
    ['Apple', ['icloud', 'apple music', 'app store'], 'digital-cloud'], ['腾讯视频', ['腾讯视频'], 'digital-video'], ['哔哩哔哩', ['哔哩哔哩', 'bilibili'], 'digital-video'],
    ['百度网盘', ['百度网盘'], 'digital-cloud'], ['爱奇艺', ['爱奇艺'], 'digital-video'], ['网易云音乐', ['网易云音乐'], 'digital-video'], ['阿里云', ['阿里云'], 'digital-cloud'],
    ['中国平安', ['平安'], 'insurance-health'], ['OpenAI', ['openai', 'chatgpt'], 'digital-cloud'], ['Nintendo', ['nintendo'], 'digital-game'], ['Notion', ['notion'], 'digital-cloud'],
    ['房东', ['房租'], 'housing-rent'], ['公司', ['工资'], 'income-salary'], ['微信红包', ['红包'], 'income-gift'],
  ];

  function createSeedState() {
    let s = baseState('2026-12-05');
    s.merchants = MERCHANTS.map(([name, aliases, categoryId], i) => ({ id: `m${i + 1}`, name, aliases, categoryId }));
    s.nextId = 100;
    const acc = (id, name, type, opening, extra = {}) => s.accounts.push({ id, name, type, currency: 'CNY', openingBalance: minor(opening), openingDate: '2026-10-01', archived: false, noBillImport: false, ...extra });
    acc('cmb', '招商银行信用卡', 'credit', -2600, { last4: '0123', repaymentDay: 18 });
    acc('huabei', '花呗', 'credit', 0, { repaymentDay: 10 });
    acc('ccb', '建设银行储蓄卡', 'debit', 12000, { last4: '4567', noBillImport: true });
    acc('alipay', '支付宝余额', 'platform', 2000);
    acc('wechat', '微信零钱', 'platform', 600);
    acc('cash', '现金', 'cash', 300);
    s.payMethodMap = { 'alipay|余额': 'alipay', 'alipay|招商银行信用卡(0123)': 'cmb', 'wechat|零钱': 'wechat', 'wechat|招商银行信用卡(0123)': 'cmb' };

    const sub = (name, icon, amount, currency, accountId, startDate, extra = {}) => createSubscription(s, { name, icon, amount: minor(amount, currency), currency, accountId, startDate, ...extra });
    sub('iCloud+ 200GB', 'icloud', 21, 'CNY', 'cmb', '2025-03-06', { keywords: ['icloud'], categoryId: 'digital-cloud' });
    sub('腾讯视频 VIP', 'tencent-video', 30, 'CNY', 'wechat', '2025-08-08', { keywords: ['腾讯视频'], categoryId: 'digital-video' });
    sub('ChatGPT Plus', 'openai', 20, 'USD', 'cmb', '2025-11-09', { keywords: ['openai', 'chatgpt'], categoryId: 'digital-cloud' });
    sub('阿里云 ECS 2核4G', 'aliyun', 99, 'CNY', 'alipay', '2026-02-12', { keywords: ['阿里云'], categoryId: 'digital-cloud' });
    sub('网易云音乐黑胶 VIP', 'netease-music', 15, 'CNY', 'alipay', '2026-01-15', { keywords: ['网易云音乐'], categoryId: 'digital-video' });
    sub('房租', 'home', 3200, 'CNY', 'ccb', '2026-03-18', { keywords: ['房租'], categoryId: 'housing-rent', graceDays: 5 });
    sub('Nintendo Switch Online', 'nintendo', 2400, 'JPY', 'cmb', '2025-12-20', { cycle: { unit: 'year', every: 1 }, keywords: ['nintendo'], categoryId: 'digital-game' });
    sub('平安百万医疗险', 'insurance', 136, 'CNY', 'alipay', '2026-01-25', { keywords: ['平安'], categoryId: 'insurance-health' });
    sub('Notion Plus', 'notion', 10, 'USD', 'cmb', '2026-11-28', { trialEnd: '2026-12-28', trialAmount: 0, keywords: ['notion'], categoryId: 'digital-cloud' });
    sub('Apple Music', 'apple-music', 11, 'CNY', 'alipay', '2025-06-01', { keywords: ['apple music'], categoryId: 'digital-video' });
    sub('哔哩哔哩大会员', 'bilibili', 15, 'CNY', 'alipay', '2025-09-02', { keywords: ['哔哩哔哩', 'bilibili'], categoryId: 'digital-video' });
    sub('百度网盘 SVIP', 'baidu-pan', 30, 'CNY', 'alipay', '2026-04-03', { keywords: ['百度网盘'], categoryId: 'digital-cloud' });
    sub('爱奇艺黄金 VIP', 'iqiyi', 25, 'CNY', 'wechat', '2026-05-26', { keywords: ['爱奇艺'], categoryId: 'digital-video' });
    settle(s); // 生成各期；房租这类「无账单导入」账户自动记账

    // 历史：除百度网盘 12/3、爱奇艺 11/26 外，过去各期都有对应的导入交易
    const hist = { id: 'b-hist', platform: 'alipay', fileName: '支付宝交易明细(20261001-20261130).csv', importedOn: '2026-12-01', status: 'active', rowCount: 0, draftIds: [], skipped: { closed: 0, duplicate: 0 } };
    s.batches.push(hist);
    let n = 0;
    const push = (t) => { s.transactions.push({ id: newId(s, 't'), version: 1, createdOn: '2026-12-01', updatedOn: '2026-12-01', note: '', time: '09:00', ...t }); };
    for (const p of s.periods.filter((x) => x.state === 'scheduled' && x.due < '2026-12-05')) {
      const x = byId(s.subscriptions, p.subscriptionId);
      if ((x.name.startsWith('百度网盘') && p.due === '2026-12-03') || (x.name.startsWith('爱奇艺') && p.due === '2026-11-26')) continue;
      let amount = toCNY(p.expected, p.currency, p.due).value;
      if (x.name.startsWith('哔哩哔哩') && p.due === '2026-12-02') amount = minor(25); // 涨价
      const platform = x.accountId === 'wechat' ? 'wechat' : 'alipay';
      push({ kind: 'expense', date: p.due, amount, currency: 'CNY', accountId: x.accountId, merchantId: (merchantFor(s, x.keywords[0]) || {}).id || null, merchantName: x.name, categoryId: x.categoryId, source: platform, platform, platformTxId: `2026${String(++n).padStart(4, '0')}22001`, batchId: 'b-hist', original: p.currency !== 'CNY' ? { amount: p.expected, currency: p.currency } : undefined });
    }
    const daily = [
      ['2026-11-10', 'income', 18500, 'ccb', '公司', '11月工资'], ['2026-11-12', 'expense', 58.5, 'alipay', '美团外卖', ''], ['2026-11-15', 'expense', 412, 'cmb', '京东', '机械键盘'],
      ['2026-11-21', 'expense', 36, 'wechat', '瑞幸咖啡', ''], ['2026-11-28', 'expense', 268, 'cmb', '盒马', ''],
    ];
    for (const [date, kind, amt, accountId, m, note] of daily) { const mm = merchantFor(s, m); push({ kind, date, amount: minor(amt), currency: 'CNY', accountId, merchantId: mm.id, merchantName: mm.name, categoryId: categoryFor(s, mm.id), source: 'manual', note }); }
    push({ kind: 'expense', date: '2026-12-01', time: '10:21', amount: minor(129), currency: 'CNY', accountId: 'alipay', merchantId: merchantFor(s, '京东').id, merchantName: '京东', categoryId: 'shopping-online', source: 'alipay', platform: 'alipay', platformTxId: '2026120122001100001', batchId: 'b-hist', note: 'USB-C 扩展坞' });
    push({ kind: 'expense', date: '2026-12-03', time: '08:40', amount: minor(13.9), currency: 'CNY', accountId: 'wechat', merchantId: merchantFor(s, '瑞幸').id, merchantName: '瑞幸咖啡', categoryId: 'food-coffee', source: 'manual' });
    push({ kind: 'expense', date: '2026-12-04', time: '08:15', amount: minor(4), currency: 'CNY', accountId: 'alipay', merchantId: merchantFor(s, '上海地铁').id, merchantName: '上海地铁', categoryId: 'transport-metro', source: 'manual' });
    settle(s);

    // 今天待确认：一份支付宝导入 + 5 条 AI 提交
    s = reduce(s, { type: 'importBill', file: 'alipayDec' });
    s = reduce(s, { type: 'aiSubmitTransaction', tx: { kind: 'expense', date: '2026-12-03', time: '08:40', amount: minor(13.9), accountId: 'wechat', merchantName: '瑞幸咖啡', note: '来自微信支付截图' } });
    s = reduce(s, { type: 'aiSubmitTransaction', tx: { kind: 'expense', date: '2026-12-04', time: '22:36', amount: minor(23.5), accountId: 'cmb', merchantName: '滴滴出行', note: '来自短信：招商银行信用卡消费提醒' } });
    s = reduce(s, { type: 'aiSubmitTransaction', tx: { kind: 'expense', date: '2026-12-05', time: '09:02', amount: minor(186.4), accountId: 'cmb', merchantName: '国家电网', note: '来自邮件：11月电费账单' } });
    s = reduce(s, { type: 'aiSubmitSubscription', sub: { name: 'Claude Pro', icon: 'claude', amount: minor(20, 'USD'), currency: 'USD', accountId: 'cmb', startDate: '2026-12-05', keywords: ['anthropic', 'claude'], categoryId: 'digital-cloud', note: '来自邮件：订阅确认' } });
    const jd = s.transactions.find((t) => t.platformTxId === '2026120122001100001');
    s = reduce(s, { type: 'aiProposeModify', targetId: jd.id, changes: { categoryId: 'shopping-digital' }, reason: '截图显示购买的是 USB-C 扩展坞，归为「购物 / 数码」更准确' });
    s.lastResult = null;
    return s;
  }

  // ───────────────────────── 示例账单文件 ─────────────────────────
  const r = (time, counterparty, amount, payMethod, extra = {}) => ({ time, counterparty, amount, payMethod, direction: '支出', status: '交易成功', goods: '', platformTxId: `${time.replace(/\D/g, '').slice(0, 12)}${Math.round(amount * 100)}`, ...extra });
  const SAMPLE_FILES = {
    alipayDec: {
      platform: 'alipay', fileName: '支付宝交易明细(20261201-20261204).csv',
      rows: [
        r('2026-12-04 19:42', '美团外卖', 36.8, '余额', { goods: '黄焖鸡米饭' }), r('2026-12-04 08:15', '上海地铁', 4, '余额', { goods: 'Metro大都会' }),
        r('2026-12-04 12:30', '全家便利店', 15.8, '余额'), r('2026-12-04 21:05', '叮咚买菜', 68.3, '招商银行信用卡(0123)'),
        r('2026-12-04 11:58', '美团外卖', 24.6, '余额', { goods: '麻辣烫' }),
        r('2026-12-03 18:20', '京东', 129, '余额', { direction: '收入', status: '退款成功', goods: '退款-USB-C 扩展坞', platformTxId: '2026120122001100001_R1' }),
        r('2026-12-03 08:10', '上海地铁', 3, '余额'), r('2026-12-03 12:45', '饿了么', 32.5, '花呗'), r('2026-12-03 19:30', '星巴克', 38, '招商银行信用卡(0123)'),
        r('2026-12-03 14:00', '全家便利店', 9.9, '余额'),
        r('2026-12-02 22:10', 'LAWSON 上海陆家嘴店', 18.5, '余额'), r('2026-12-02 08:12', '上海地铁', 4, '余额'), r('2026-12-02 12:20', '美团外卖', 28.9, '余额'),
        r('2026-12-02 17:40', '哈啰出行', 1.5, '余额', { goods: '单车骑行' }), r('2026-12-02 10:00', '一卡通充值', 50, '余额', { status: '交易关闭' }),
        r('2026-12-01 20:15', '拼多多-趣味家居店', 25.8, '花呗'), r('2026-12-01 08:05', '上海地铁', 4, '余额'), r('2026-12-01 12:10', '美团外卖', 31.2, '余额'),
        r('2026-12-01 18:30', '盒马', 86.4, '招商银行信用卡(0123)'),
        r('2026-12-01 10:21', '京东', 129, '余额', { platformTxId: '2026120122001100001', goods: 'USB-C 扩展坞' }),
      ],
    },
    wechatDec: {
      platform: 'wechat', fileName: '微信支付账单(20261204-20261205).xlsx',
      rows: [
        r('2026-12-05 07:50', '爱奇艺', 25, '零钱', { goods: '爱奇艺黄金VIP会员 连续包月' }), r('2026-12-05 09:10', '老盛昌汤包', 18, '零钱'),
        r('2026-12-05 12:15', '美团外卖', 33, '零钱', { goods: '轻食沙拉' }), r('2026-12-04 15:00', '一点点', 16, '零钱'),
        r('2026-12-05 18:00', '微信红包', 66, '零钱', { direction: '收入', goods: '生日红包' }), r('2026-12-04 10:00', '美团外卖', 20, '零钱', { status: '交易关闭' }),
      ],
    },
  };

  // ───────────────────────── 状态面板：自由操作与引导演练 ─────────────────────────
  const ACTIONS = [
    { label: '导入示例微信账单', action: { type: 'importBill', file: 'wechatDec' } },
    { label: '再导入一次 12 月支付宝账单（应全部被去重跳过）', action: { type: 'importBill', file: 'alipayDec' } },
    { label: '把支付宝「花呗」对应到花呗账户', action: { type: 'mapPayMethod', platform: 'alipay', payMethod: '花呗', accountId: 'huabei' } },
    { label: '批量确认没有问题的草稿', action: { type: 'confirmAllClean' } },
    { label: '撤销最近一次导入', action: { type: 'undoBatch', find: { batch: 'latest' } } },
    { label: '确认 AI 的修改提议', action: { type: 'confirmDraft', find: { draft: 'proposal' } } },
    { label: '手动改一下 12月1日 京东 的备注', action: { type: 'editTransaction', find: { tx: true, merchant: '京东', date: '2026-12-01' }, changes: { note: 'USB-C 扩展坞（七合一）' } } },
    { label: '时间快进 1 天', action: { type: 'advanceDays', days: 1 } },
    { label: '时间快进 7 天', action: { type: 'advanceDays', days: 7 } },
    { label: '把支付宝余额校准为 ¥1,500.00', action: { type: 'calibrateBalance', accountId: 'alipay', actual: minor(1500) } },
  ];

  const SCENARIOS = [
    {
      id: 'happy', title: '导入并确认（正常路径）',
      description: '导入一份微信账单，批量确认没有问题的草稿。留意：交易关闭的那笔被跳过；爱奇艺那笔扣费自动对上了 11 月 26 日「可能漏扣」的一期；未知商户留在草稿箱等你选分类。',
      steps: [
        { label: '导入微信账单', action: { type: 'importBill', file: 'wechatDec' } },
        { label: '批量确认没有问题的草稿', action: { type: 'confirmAllClean' } },
        { label: '去订阅页看爱奇艺', navigate: 'subscriptions' },
      ],
    },
    {
      id: 'dup-refund', title: '疑似重复与退款',
      description: '12月4日 上海地铁 ¥4.00 你已经手动记过，导入的同一笔被标为疑似重复，不能直接确认。京东退款会自动关联到 12月1日 的原支出，本月支出随之冲减。',
      steps: [
        { label: '直接确认「上海地铁 ¥4.00」（应被拒绝）', action: { type: 'confirmDraft', find: { draft: true, merchant: '上海地铁', date: '2026-12-04', amount: 400 } } },
        { label: '选择「丢弃这条」', action: { type: 'resolveDuplicate', decision: 'discard', find: { draft: true, merchant: '上海地铁', date: '2026-12-04', amount: 400 } } },
        { label: '确认京东退款', action: { type: 'confirmDraft', find: { draft: true, merchant: '京东', date: '2026-12-03' } } },
        { label: '看本月支出', navigate: 'overview' },
      ],
    },
    {
      id: 'undo', title: '撤销导入（改过的保留）',
      description: '导入并确认后，你手动改了其中一笔。撤销这次导入时，没改过的交易被删除，改过的那笔保留下来，避免误删你的修改。',
      steps: [
        { label: '导入微信账单', action: { type: 'importBill', file: 'wechatDec' } },
        { label: '批量确认没有问题的草稿', action: { type: 'confirmAllClean' } },
        { label: '把 12月5日 美团外卖 改成 ¥35.00', action: { type: 'editTransaction', find: { tx: true, merchant: '美团外卖', date: '2026-12-05' }, changes: { amount: minor(35) } } },
        { label: '撤销这次导入', action: { type: 'undoBatch', find: { batch: 'latest' } } },
      ],
    },
    {
      id: 'conflict', title: 'AI 修改提议与冲突（应被拒绝的操作）',
      description: 'AI 提议把 12月1日 京东 的分类改为「数码」。在你确认之前，你先手动改了这笔交易，原记录变成第 2 版，确认 AI 提议会被拒绝并标为冲突；按最新内容重新生成对比后才能确认。',
      steps: [
        { label: '先手动改京东的备注', action: { type: 'editTransaction', find: { tx: true, merchant: '京东', date: '2026-12-01' }, changes: { note: 'USB-C 扩展坞（七合一）' } } },
        { label: '确认 AI 的修改提议（应被拒绝）', action: { type: 'confirmDraft', find: { draft: 'proposal' } } },
        { label: '按最新内容重新生成对比', action: { type: 'refreshProposal', find: { draft: 'proposal' } } },
        { label: '再次确认', action: { type: 'confirmDraft', find: { draft: 'proposal' } } },
      ],
    },
    {
      id: 'periods', title: '订阅到期、漏扣与自动记账',
      description: '时间往前走。iCloud+ 12月6日 没有对应交易，先进入宽限期，过了 3 天变成可能漏扣；房租扣款账户标为「无账单导入」，到期自动记账；哔哩哔哩涨价后可以按实际扣费更新价格。',
      steps: [
        { label: '时间快进 2 天（到 12月7日）', action: { type: 'advanceDays', days: 2 } },
        { label: '时间快进 13 天（到 12月20日）', action: { type: 'advanceDays', days: 13 } },
        { label: '跳过 iCloud+ 12月6日 这一期', action: { type: 'skipPeriod', find: { period: { subscription: 'iCloud', due: '2026-12-06' } } } },
        { label: '哔哩哔哩按实际扣费更新价格', action: { type: 'updatePriceFromActual', find: { subscription: '哔哩哔哩' } } },
      ],
    },
    {
      id: 'ledger', title: '记一笔、还款与余额校准',
      description: '手动记一笔午饭；用储蓄卡给信用卡还款（转账，不算支出）；再把支付宝余额校准为实际值，差额单独记为「余额调整」，不进收支统计。',
      steps: [
        { label: '记一笔：美团外卖 ¥32.00（微信零钱）', action: { type: 'addTransaction', tx: { kind: 'expense', amount: minor(32), accountId: 'wechat', merchantName: '美团外卖' } } },
        { label: '转账：建设银行储蓄卡 → 招商银行信用卡 ¥2,000.00', action: { type: 'addTransaction', tx: { kind: 'transfer', amount: minor(2000), accountId: 'ccb', toAccountId: 'cmb', note: '信用卡还款' } } },
        { label: '把支付宝余额校准为 ¥1,500.00', action: { type: 'calibrateBalance', accountId: 'alipay', actual: minor(1500) } },
        { label: '看账户页', navigate: 'accounts' },
      ],
    },
  ];

  return {
    VERSION: 'prototype-2026-12-05',
    CURRENCIES, minor, major, formatMoney, toCNY, formatDate, weekday, addDays, diffDays,
    createEmptyState, createSeedState, reduce, select,
    SAMPLE_FILES, ACTIONS, SCENARIOS, PLATFORM_LABEL, KIND_LABEL,
  };
});
