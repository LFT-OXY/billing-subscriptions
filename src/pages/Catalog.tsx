import { useState, type DragEvent } from 'react';
import { useSearchParams } from 'react-router';
import { ArrowDown, ArrowRightLeft, ArrowUp, Check, ChevronDown, FolderTree, GitMerge, GripVertical, MoreHorizontal, Pencil, Plus, Search, SearchX, Split, Store, Trash2, Undo2, Waypoints, X } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Card, CardTitle, categoryItems, ConfirmDialog, EmptyState, ErrorState, Field, PageHeader, Segmented, SkeletonRows, StatusTag } from '@/components/common';
import { Select } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Tooltip } from '@/components/ui/tooltip';
import { api, ApiError, type Result } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useCategories, useLedgerAction, useMe, useMergePreview, useMerchants, useMerges, useRules, useSplitPreview } from '@/lib/queries';
import type { Category, CategoryRule, CategoryUsage, Merchant } from '@/lib/types';

const ct = t.ui.catalog;
type Tab = 'categories' | 'merchants' | 'rules';
type Kind = 'expense' | 'income';
const TABS: Tab[] = ['categories', 'merchants', 'rules'];
type Source = 'all' | CategoryRule['source'];
const SOURCES: Source[] = ['all', 'learned', 'manual'];

/** 「分类与商户」页：分类 / 商户 / 规则三个标签，标签与收支类型写在地址参数里 */
export function Catalog() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.includes(params.get('tab') as Tab) ? (params.get('tab') as Tab) : 'categories';
  const kind: Kind = params.get('kind') === 'income' ? 'income' : 'expense';
  // 空值（如清空搜索）不留在地址里
  const set = (next: Record<string, string>) => setParams(Object.fromEntries(Object.entries({ ...Object.fromEntries(params), ...next }).filter(([, v]) => v)), { replace: true });
  return (
    <>
      <PageHeader title={ct.title} subtitle={ct.subtitle}
        actions={<Segmented label={ct.tabsLabel} value={tab} onChange={(v) => set({ tab: v })} options={TABS.map((v) => ({ value: v, label: ct.tabs[v] }))} />} />
      {tab === 'categories' && <Categories kind={kind} onKind={(k) => set({ kind: k })} />}
      {tab === 'merchants' && <Merchants q={params.get('q') ?? ''} onQ={(q) => set({ q })} />}
      {tab === 'rules' && <Rules source={SOURCES.includes(params.get('source') as Source) ? (params.get('source') as Source) : 'all'} onSource={(v) => set({ source: v === 'all' ? '' : v })} />}
    </>
  );
}

type Editing = { id?: string; parentId: string | null; name: string };
type Pending = { cat: Category; usage: CategoryUsage | null };
const used = (u: CategoryUsage) => u.transactions + u.subscriptions + u.rules > 0;

function Categories({ kind, onKind }: { kind: Kind; onKind: (k: Kind) => void }) {
  const q = useCategories();
  const all = q.data?.items ?? [];
  const list = all.filter((c) => c.kind === kind);
  const tops = list.filter((c) => !c.parentId);
  const childrenOf = (id: string) => list.filter((c) => c.parentId === id);
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [moving, setMoving] = useState<Category | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [dragging, setDragging] = useState<Category | null>(null);

  const save = useLedgerAction((e: Editing) => (e.id ? api.put<Result>(`/api/categories/${e.id}`, { name: e.name }) : api.post<Result>('/api/categories', { name: e.name, parentId: e.parentId, kind })), { silent: true, onDone: () => setEditing(null) });
  const reorder = useLedgerAction((ids: string[]) => api.post<Result>('/api/categories/reorder', { ids }), { silent: true });
  const del = useLedgerAction(({ id, targetId }: { id: string; targetId?: string }) => api.del<Result>(`/api/categories/${id}${targetId ? `?targetId=${encodeURIComponent(targetId)}` : ''}`), { onDone: () => setPending(null) });

  const siblingsOf = (c: Category) => (c.parentId ? childrenOf(c.parentId) : tops);
  const shift = (c: Category, by: -1 | 1) => {
    const ids = siblingsOf(c).map((x) => x.id);
    const i = ids.indexOf(c.id);
    if (i + by < 0 || i + by >= ids.length) return;
    [ids[i], ids[i + by]] = [ids[i + by], ids[i]];
    reorder.mutate(ids);
  };
  const askDelete = (c: Category) => {
    // 有子分类的大类由服务端拒绝并说明原因；在用的先选迁移目标
    if (!c.parentId && childrenOf(c.id).length) return del.mutate({ id: c.id });
    setPending({ cat: c, usage: used(c.usage) ? c.usage : null });
  };
  const dropOn = (target: Category) => {
    if (!dragging || dragging.id === target.id || dragging.parentId !== target.parentId) return;
    const ids = siblingsOf(target).map((x) => x.id).filter((x) => x !== dragging.id);
    ids.splice(ids.indexOf(target.id), 0, dragging.id);
    reorder.mutate(ids);
  };
  const dnd = (c: Category) => ({
    onDragOver: (e: DragEvent) => {
      if (dragging && dragging.id !== c.id && dragging.parentId === c.parentId) e.preventDefault();
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      dropOn(c);
      setDragging(null);
    },
  });
  const handle = (c: Category) => (
    <Tooltip content={ct.drag(c.name)}>
    <span draggable aria-label={ct.drag(c.name)} className="grid h-6 w-3.5 shrink-0 cursor-grab place-items-center text-text-2 active:cursor-grabbing"
      onDragStart={(e) => {
        setDragging(c);
        e.dataTransfer.effectAllowed = 'move';
        const row = (e.currentTarget as HTMLElement).closest('[data-cat-row]');
        if (row) e.dataTransfer.setDragImage(row, 16, 16);
      }}
      onDragEnd={() => setDragging(null)}>
      <GripVertical className="size-3.5" aria-hidden />
    </span>
    </Tooltip>
  );
  const editor = (e: Editing) => (
    <form className="flex min-w-0 flex-1 items-center gap-2" onSubmit={(ev) => { ev.preventDefault(); save.mutate(e); }}>
      <Input autoFocus className="h-9" value={e.name} aria-label={ct.newName} placeholder={ct.newName} onChange={(ev) => setEditing({ ...e, name: ev.target.value })} />
      <Button size="sm" type="submit" disabled={!e.name.trim() || save.isPending}>{t.ui.common.save}</Button>
      <Button size="sm" type="button" variant="secondary" onClick={() => setEditing(null)}>{t.ui.common.cancel}</Button>
    </form>
  );
  const isEditing = (c: Category) => editing?.id === c.id;

  const menu = (c: Category) => {
    const sibs = siblingsOf(c);
    const i = sibs.findIndex((x) => x.id === c.id);
    return (
      <DropdownMenu>
        <DropdownMenuTrigger aria-label={ct.more(c.name)} className="grid size-8 shrink-0 place-items-center rounded-full text-text-2 outline-none hover:bg-fill hover:text-text focus-visible:ring-3 focus-visible:ring-ring/50 max-md:-m-1.5 max-md:size-11">
          <MoreHorizontal className="size-[18px]" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => setEditing({ id: c.id, parentId: c.parentId, name: c.name })}><Pencil aria-hidden />{ct.rename}</DropdownMenuItem>
          <DropdownMenuItem disabled={i <= 0} onClick={() => shift(c, -1)}><ArrowUp aria-hidden />{ct.moveUp}</DropdownMenuItem>
          <DropdownMenuItem disabled={i >= sibs.length - 1} onClick={() => shift(c, 1)}><ArrowDown aria-hidden />{ct.moveDown}</DropdownMenuItem>
          {c.parentId && <DropdownMenuItem disabled={tops.length < 2} onClick={() => setMoving(c)}><ArrowRightLeft aria-hidden />{ct.moveTo}</DropdownMenuItem>}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => askDelete(c)}><Trash2 aria-hidden />{ct.del}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  return (
    <Card>
      <CardTitle extra={<Segmented label={ct.kindLabel} value={kind} onChange={onKind} options={[{ value: 'expense', label: ct.expense }, { value: 'income', label: ct.income }]} />}>{ct.tree}</CardTitle>
      <p className="mb-3 text-[14px] text-text-2">{ct.lead}</p>
      {q.isPending ? <SkeletonRows rows={5} /> : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : !tops.length && editing?.parentId !== null ? (
        <EmptyState icon={FolderTree} title={ct.empty} lead={ct.emptyLead} />
      ) : (
        <ul className="divide-y divide-sep rounded-inner bg-inset" data-category-tree>
          {tops.map((p) => {
            const kids = childrenOf(p.id);
            const open = !collapsed.includes(p.id);
            const total = p.usage.transactions + kids.reduce((s, c) => s + c.usage.transactions, 0);
            return (
              <li key={p.id} data-category={p.name}>
                <div data-cat-row {...dnd(p)} className={cn('flex min-h-[52px] items-center gap-2 px-3 py-2', dragging?.id === p.id && 'opacity-50')}>
                  {handle(p)}
                  {isEditing(p) ? editor(editing!) : (
                    <>
                      <button type="button" aria-expanded={open} aria-label={ct.toggle(p.name)} onClick={() => setCollapsed(open ? [...collapsed, p.id] : collapsed.filter((x) => x !== p.id))}
                        className="flex min-w-0 flex-1 items-center gap-2 rounded-[8px] text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                        <ChevronDown className={cn('size-4 shrink-0 text-text-2 transition-transform duration-150', !open && '-rotate-90')} aria-hidden />
                        <span className="max-w-[60%] shrink-0 truncate text-[16px] font-semibold">{p.name}</span>
                        {/* 放不下时只截子分类数，笔数一定显示 */}
                        <span className="num flex min-w-0 gap-1 text-[13px] text-text-2"><span className="truncate">{ct.metaChildren(kids.length)}</span><span className="shrink-0">{ct.count(total)}</span></span>
                      </button>
                      <Button variant="ghost" size="sm" onClick={() => { setEditing({ parentId: p.id, name: '' }); setCollapsed(collapsed.filter((x) => x !== p.id)); }}><Plus aria-hidden /><span className="max-sm:sr-only">{ct.addSub}</span></Button>
                      {menu(p)}
                    </>
                  )}
                </div>
                {open && (kids.length > 0 || (editing && !editing.id && editing.parentId === p.id)) && (
                  <ul className="pb-2 pl-[52px] max-sm:pl-7">
                    {kids.map((c) => (
                      <li key={c.id} data-category={c.name} data-cat-row {...dnd(c)} className={cn('flex min-h-11 items-center gap-2 rounded-[10px] py-1 pr-3 pl-1 hover:bg-fill', dragging?.id === c.id && 'opacity-50')}>
                        {handle(c)}
                        {isEditing(c) ? editor(editing!) : (
                          <>
                            <span className="min-w-0 flex-1 truncate text-[15px]">{c.name}</span>
                            <span className="num shrink-0 text-[13px] text-text-2">{ct.count(c.usage.transactions)}</span>
                            {menu(c)}
                          </>
                        )}
                      </li>
                    ))}
                    {editing && !editing.id && editing.parentId === p.id && <li className="flex py-1 pr-3 pl-8">{editor(editing)}</li>}
                  </ul>
                )}
              </li>
            );
          })}
          {editing && !editing.id && editing.parentId === null && <li className="flex px-3 py-2">{editor(editing)}</li>}
        </ul>
      )}
      {!(editing && !editing.id && editing.parentId === null) && (
        <Button variant="secondary" className="mt-3" onClick={() => setEditing({ parentId: null, name: '' })}><Plus aria-hidden />{ct.addTop}</Button>
      )}
      <MoveDialog key={moving?.id ?? 'none'} cat={moving} tops={tops} onClose={() => setMoving(null)} />
      <ConfirmDialog open={!!pending && !pending.usage} onOpenChange={(o) => !o && setPending(null)} title={ct.deleteTitle(pending?.cat.name ?? '')} body={ct.deleteBody} confirmLabel={t.ui.common.delete} busy={del.isPending}
        onConfirm={() => pending && del.mutate({ id: pending.cat.id }, {
          // 列表里的数量过期（期间有新交易）时服务端返回 409 与最新数量，改为要求选目标
          onError: (e) => { if (e instanceof ApiError && e.status === 409) setPending({ cat: pending.cat, usage: (e.body as Result<{ usage: CategoryUsage }>).data?.usage ?? pending.cat.usage }); },
        })} />
      <MigrateDialog key={pending?.cat.id ?? 'none'} pending={pending?.usage ? pending : null} cats={list} busy={del.isPending} onClose={() => setPending(null)} onConfirm={(targetId) => pending && del.mutate({ id: pending.cat.id, targetId })} />
    </Card>
  );
}

function MoveDialog({ cat, tops, onClose }: { cat: Category | null; tops: Category[]; onClose: () => void }) {
  const [to, setTo] = useState('');
  const move = useLedgerAction((parentId: string) => api.post<Result>(`/api/categories/${cat!.id}/move`, { parentId }), { onDone: onClose });
  return (
    <Dialog open={!!cat} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle className="pr-10">{ct.moveTitle(cat?.name ?? '')}</DialogTitle></DialogHeader>
        <Field label={ct.moveField} htmlFor="cat-move-to">
          <Select id="cat-move-to" value={to} onValueChange={setTo}
            items={[{ value: '', label: ct.movePick, disabled: true }, ...tops.filter((p) => p.id !== cat?.parentId).map((p) => ({ value: p.id, label: p.name }))]} />
        </Field>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>{t.ui.common.cancel}</Button>
          <Button disabled={!to || move.isPending} onClick={() => move.mutate(to)}>{ct.move}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MigrateDialog({ pending, cats, busy, onClose, onConfirm }: { pending: Pending | null; cats: Category[]; busy: boolean; onClose: () => void; onConfirm: (targetId: string) => void }) {
  const [to, setTo] = useState('');
  const close = onClose;
  // 目标只列同收支类型、不是自己也不是自己子分类的分类
  const targets = pending ? cats.filter((c) => c.id !== pending.cat.id && c.parentId !== pending.cat.id) : [];
  return (
    <Dialog open={!!pending} onOpenChange={(o) => !o && close()}>
      <DialogContent data-migrate-dialog>
        <DialogHeader>
          <DialogTitle className="pr-10">{ct.migrateTitle(pending?.cat.name ?? '')}</DialogTitle>
          {pending?.usage && <DialogDescription className="num">{ct.migrateBody(pending.usage)}</DialogDescription>}
        </DialogHeader>
        <Field label={ct.migrateTo} htmlFor="cat-migrate-to">
          <Select id="cat-migrate-to" value={to} onValueChange={setTo} items={[{ value: '', label: ct.migratePick, disabled: true }, ...categoryItems(targets)]} />
        </Field>
        <DialogFooter>
          <Button variant="secondary" onClick={close}>{t.ui.common.cancel}</Button>
          <Button variant="destructive" disabled={!to || busy} onClick={() => onConfirm(to)}>{ct.migrate}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const mt = ct.merchants;
/** 按商户名或任一别名搜索，不区分大小写 */
const matches = (m: Merchant, q: string) => {
  const k = q.trim().toLowerCase();
  return !k || m.name.toLowerCase().includes(k) || m.aliases.some((a) => a.alias.toLowerCase().includes(k));
};

function Merchants({ q, onQ }: { q: string; onQ: (q: string) => void }) {
  const list = useMerchants();
  const me = useMe();
  const all = list.data?.items ?? [];
  // 接口按建立顺序返回（交易页下拉用）；这里最近用过的在前，没交易的按名称
  const shown = all.filter((m) => matches(m, q)).sort((a, b) => (b.lastDate ?? '').localeCompare(a.lastDate ?? '') || a.name.localeCompare(b.name, 'zh-CN'));
  // 勾选顺序即弹窗里的顺序；已不在列表里的（被合并或删除）不算
  const [picked, setPicked] = useState<string[]>([]);
  const pickedItems = picked.map((id) => all.find((m) => m.id === id)).filter((m): m is Merchant => !!m);
  const [merging, setMerging] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; name: string; error?: string } | null>(null);
  const [aliasing, setAliasing] = useState<{ id: string; alias: string; error?: string } | null>(null);
  const [deleting, setDeleting] = useState<Merchant | null>(null);
  const [splitting, setSplitting] = useState<Merchant | null>(null);
  const year = me.data?.today.slice(0, 4);

  const rename = useLedgerAction((r: { id: string; name: string }) => api.put<Result>(`/api/merchants/${r.id}`, { name: r.name }), { fieldErrors: true, onDone: () => setRenaming(null) });
  const addAlias = useLedgerAction((a: { id: string; alias: string }) => api.post<Result>(`/api/merchants/${a.id}/aliases`, { alias: a.alias }), { fieldErrors: true, onDone: () => setAliasing(null) });
  const removeAlias = useLedgerAction(({ id, aliasId }: { id: string; aliasId: string }) => api.del<Result>(`/api/merchants/${id}/aliases/${aliasId}`));
  const del = useLedgerAction((id: string) => api.del<Result>(`/api/merchants/${id}`), { onDone: () => setDeleting(null) });
  // 有交易的商户直接交给服务端拒绝，提示先合并；没有交易的二次确认
  const askDelete = (m: Merchant) => (m.txCount ? del.mutate(m.id) : setDeleting(m));
  const toggle = (id: string) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);

  // 服务端带 field 的拒绝（重名、别名已被占用）显示在输入框下方
  const fieldError = (field: string, set: (msg: string) => void) => ({ onError: (e: Error) => { if (e instanceof ApiError && e.field === field) set(e.message); } });
  const submitRename = (r: { id: string; name: string }) => rename.mutate(r, fieldError('name', (error) => setRenaming({ ...r, error })));
  const submitAlias = (a: { id: string; alias: string }) => addAlias.mutate(a, fieldError('alias', (error) => setAliasing({ ...a, error })));
  const inline = (id: string, value: string, error: string | undefined, label: string, placeholder: string, busy: boolean, onChange: (v: string) => void, onSubmit: () => void, onCancel: () => void) => (
    <form className="grid w-full min-w-0 gap-1.5" onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Input autoFocus className="h-9 min-w-0 flex-1 basis-40" value={value} aria-label={label} placeholder={placeholder} onChange={(e) => onChange(e.target.value)}
          aria-invalid={!!error || undefined} aria-describedby={error ? `${id}-err` : undefined} onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }} />
        <Button size="sm" type="submit" disabled={!value.trim() || busy}>{t.ui.common.save}</Button>
        <Button size="sm" type="button" variant="secondary" onClick={onCancel}>{t.ui.common.cancel}</Button>
      </div>
      {error && <p id={`${id}-err`} className="text-[13px] font-medium text-warn-text" role="alert">{error}</p>}
    </form>
  );

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
      <Card>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <label className="flex h-10 min-w-0 flex-1 basis-36 items-center gap-1.5 rounded-ctl bg-inset px-2.5 focus-within:ring-3 focus-within:ring-ring/50">
            <Search className="size-[18px] shrink-0 text-text-2" aria-hidden />
            <Input type="search" value={q} onChange={(e) => onQ(e.target.value)} placeholder={mt.search} aria-label={mt.search}
              className="h-auto min-w-0 flex-1 rounded-none border-0 bg-transparent px-0 py-0 shadow-none focus-visible:ring-0 text-base placeholder:text-text-2" />
          </label>
          <Tooltip content={pickedItems.length < 2 ? mt.mergeHint : undefined}>
            {/* 禁用的按钮收不到指针事件，悬停提示挂在外层 */}
            <span className="inline-flex"><Button disabled={pickedItems.length < 2} onClick={() => setMerging(true)} className="max-sm:px-3"><GitMerge aria-hidden />{mt.merge(pickedItems.length)}</Button></span>
          </Tooltip>
        </div>
        <p className="num mb-2 text-[13px] text-text-2">
          {[mt.total(all.length), q.trim() && mt.found(shown.length), pickedItems.length > 0 && mt.picked(pickedItems.length)].filter(Boolean).join(' · ')}
        </p>
        {list.isPending ? <SkeletonRows rows={5} /> : list.isError ? <ErrorState error={list.error} onRetry={() => void list.refetch()} /> : !all.length ? (
          <EmptyState icon={Store} title={mt.empty} lead={mt.emptyLead} />
        ) : !shown.length ? (
          <EmptyState icon={SearchX} title={mt.noMatch(q.trim())} lead={mt.noMatchLead} action={<Button variant="secondary" onClick={() => onQ('')}>{mt.clear}</Button>} />
        ) : (
          <ul className="grid gap-1" data-merchant-list>
            {shown.map((m) => {
              const on = picked.includes(m.id);
              // 深色下选中底色淡一档：8% 时 13px 次要文字只有 4.48:1
              return (
                <li key={m.id} data-merchant={m.name} className={cn('flex items-start gap-3 rounded-inner px-2 py-3', on ? 'bg-accent-c/8 dark:bg-accent-c/5' : 'border-b border-sep last:border-b-0')}>
                  {/* 手机上勾选框外包 44px 点击区，负外边距让勾选框仍在原位 */}
                  <label className="mt-1 grid shrink-0 cursor-pointer place-items-center max-md:-mx-3.5 max-md:-mt-2.5 max-md:-mb-3.5 max-md:size-11">
                    <Checkbox checked={on} onCheckedChange={() => toggle(m.id)} aria-label={mt.pick(m.name)} />
                  </label>
                  <div className="min-w-0 flex-1">
                    {renaming?.id === m.id ? inline(`rename-${m.id}`, renaming.name, renaming.error, mt.newName, mt.newName, rename.isPending, (name) => setRenaming({ id: m.id, name }), () => submitRename(renaming), () => setRenaming(null)) : (
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className="min-w-0 text-[16px] font-semibold break-words">{m.name}</span>
                        <span className="num text-[13px] text-text-2">{mt.meta(m.txCount, m.lastDate && mt.lastDate(m.lastDate, m.lastDate.slice(0, 4) === year))}</span>
                      </div>
                    )}
                    {/* 手机上行距加到 10px，正好放下「×」上下各伸出的点击区，不压到下一行 */}
                    <ul className="mt-1.5 flex flex-wrap items-center gap-1.5 max-md:gap-y-2.5" aria-label={mt.aliasName}>
                      {m.aliases.map((a) => (
                        <li key={a.id} className="inline-flex max-w-full items-center rounded-full bg-fill py-0.5 pr-0.5 pl-2 text-[13px]">
                          <span className="min-w-0 break-all">{a.alias}</span>
                          <Tooltip content={mt.removeAlias(a.alias)}>
                          <button type="button" aria-label={mt.removeAlias(a.alias)} disabled={removeAlias.isPending}
                            onClick={() => removeAlias.mutate({ id: m.id, aliasId: a.id })}
                            // 手机上用伪元素把点击区补到 44px（左伸进别名文字、右不越过胶囊间距），胶囊大小不变
                            className="relative ml-0.5 grid size-5 shrink-0 place-items-center rounded-full text-text-2 outline-none hover:bg-sep hover:text-text focus-visible:ring-3 focus-visible:ring-ring/50 max-md:after:absolute max-md:after:-inset-y-3 max-md:after:-right-1.5 max-md:after:-left-[18px] max-md:after:content-['']">
                            <X className="size-3" aria-hidden />
                          </button>
                          </Tooltip>
                        </li>
                      ))}
                      {aliasing?.id !== m.id && (
                        <li>
                          <button type="button" onClick={() => setAliasing({ id: m.id, alias: '' })}
                            // 没有别名胶囊时去掉左内边距，与商户名左对齐
                            className={cn('inline-flex items-center gap-0.5 rounded-full py-0.5 pr-2 text-[13px] font-medium text-accent-text outline-none hover:bg-accent-soft focus-visible:ring-3 focus-visible:ring-ring/50', m.aliases.length ? 'pl-2' : 'pl-0')}>
                            <Plus className="size-3" aria-hidden />{mt.addAlias}
                          </button>
                        </li>
                      )}
                    </ul>
                    {aliasing?.id === m.id && (
                      <div className="mt-2">{inline(`alias-${m.id}`, aliasing.alias, aliasing.error, mt.aliasName, mt.aliasPh, addAlias.isPending, (alias) => setAliasing({ id: m.id, alias }), () => submitAlias(aliasing), () => setAliasing(null))}</div>
                    )}
                    <p className="mt-1.5 text-[13px] text-text-2">{mt.defaultCategory}{m.autoCategoryLabel ?? mt.noCategory}</p>
                  </div>
                  <DropdownMenu>
                    <DropdownMenuTrigger aria-label={mt.more(m.name)} className="grid size-8 shrink-0 place-items-center rounded-full text-text-2 outline-none hover:bg-fill hover:text-text focus-visible:ring-3 focus-visible:ring-ring/50 max-md:-m-1.5 max-md:size-11">
                      <MoreHorizontal className="size-[18px]" aria-hidden />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => setRenaming({ id: m.id, name: m.name })}><Pencil aria-hidden />{mt.rename}</DropdownMenuItem>
                      <Tooltip content={m.aliases.length ? undefined : mt.splitNoAlias} side="left">
                        <div><DropdownMenuItem disabled={!m.aliases.length} onClick={() => setSplitting(m)}><Split aria-hidden />{mt.split}</DropdownMenuItem></div>
                      </Tooltip>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onClick={() => askDelete(m)}><Trash2 aria-hidden />{mt.del}</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      <MergeHistory year={year} />
      <MergeDialog key={merging ? pickedItems.map((m) => m.id).join() : 'closed'} open={merging} items={pickedItems} onClose={() => setMerging(false)} onDone={() => { setMerging(false); setPicked([]); }} />
      <SplitDialog key={splitting?.id ?? 'closed'} m={splitting} onClose={() => setSplitting(null)} />
      <ConfirmDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)} title={mt.deleteTitle(deleting?.name ?? '')} body={mt.deleteBody} confirmLabel={t.ui.common.delete}
        busy={del.isPending} onConfirm={() => deleting && del.mutate(deleting.id)} />
    </div>
  );
}

/** 合并弹窗：选保留的商户，预览由服务端按同一套规则算出 */
function MergeDialog({ open, items, onClose, onDone }: { open: boolean; items: Merchant[]; onClose: () => void; onDone: () => void }) {
  const [keepId, setKeepId] = useState(items[0]?.id ?? '');
  const ids = items.map((m) => m.id);
  const preview = useMergePreview(keepId, ids, open && items.length >= 2);
  const merge = useLedgerAction(() => api.post<Result>('/api/merchants/merge', { keepId, ids }), { onDone });
  const p = preview.data;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      {/* 桌面上顶边固定在按 448px 高居中的位置（基线），预览加载或换保留商户时高度变化只往下长，弹窗不上下跳 */}
      <DialogContent data-merge-dialog className="md:top-[max(24px,calc(50dvh-224px))] md:max-h-[calc(100dvh-max(24px,calc(50dvh-224px))-12px)] md:translate-y-0">
        <DialogHeader>
          <DialogTitle className="pr-10">{mt.mergeTitle(items.length)}</DialogTitle>
          <DialogDescription>{mt.mergeLead}</DialogDescription>
        </DialogHeader>
        <fieldset className="grid gap-2">
          <legend className="mb-1.5 text-[14px] font-medium">{mt.keep}</legend>
          <RadioGroup aria-label={mt.keep} value={keepId} onValueChange={(v) => setKeepId(v as string)}>
          {items.map((m) => (
            <label key={m.id} className={cn('flex cursor-pointer items-center gap-3 rounded-inner border px-3 py-2.5 focus-within:ring-3 focus-within:ring-ring/50', keepId === m.id ? 'border-accent-c bg-accent-c/8' : 'border-sep')}>
              <RadioGroupItem value={m.id} />
              <span className="min-w-0 flex-1">
                <span className="font-semibold break-words">{m.name}</span>
                {/* 弹窗玻璃底上 13px 的次要色对比不足 4.5:1，这里加深一档 */}
                <span className="num ml-2 text-[13px] text-[color-mix(in_srgb,var(--text)_60%,var(--text-2))]">{mt.keepMeta(m.txCount, m.autoCategoryLabel)}</span>
              </span>
            </label>
          ))}
          </RadioGroup>
        </fieldset>
        <div className="min-h-[7.5rem] rounded-inner bg-inset p-3 text-[14px]" aria-live="polite">
          <p className="mb-1.5 font-medium">{mt.after}</p>
          {preview.isPending ? <SkeletonRows rows={3} /> : preview.isError ? <ErrorState error={preview.error} onRetry={() => void preview.refetch()} /> : p && (
            <>
              <ul className="num grid gap-1 text-text-2">
                {[mt.previewTx(p.txCount, p.draftCount, p.keepName), mt.previewAliases(p.aliases), mt.previewRule(p.rule, p.keepName)].map((line) => (
                  <li key={line} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-ok-text" aria-hidden /><span className="min-w-0 break-words">{line}</span></li>
                ))}
              </ul>
              {p.categoryDiffers && (
                <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1"><StatusTag tone="warning" label={mt.categoryDiffers} /><span className="text-text-2">{mt.categoryKept}</span></p>
              )}
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>{t.ui.common.cancel}</Button>
          <Button disabled={!p || merge.isPending} onClick={() => merge.mutate(undefined)}><GitMerge aria-hidden />{mt.mergeDo}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 拆出别名弹窗：选别名、填新商户名（默认跟着别名），可选同时迁走导入交易；笔数由服务端按同一套规则算出 */
function SplitDialog({ m, onClose }: { m: Merchant | null; onClose: () => void }) {
  const [aliasId, setAliasId] = useState(m?.aliases[0]?.id ?? '');
  // null 表示还没改过名称，跟着所选别名走
  const [name, setName] = useState<string | null>(null);
  const [move, setMove] = useState(true);
  const [error, setError] = useState<string>();
  const alias = m?.aliases.find((a) => a.id === aliasId)?.alias ?? '';
  const value = name ?? alias;
  const preview = useSplitPreview(m?.id ?? '', aliasId, !!m && !!aliasId);
  const split = useLedgerAction((v: { name: string; moveTransactions: boolean }) => api.post<Result>(`/api/merchants/${m!.id}/split`, { aliasId, ...v }), { fieldErrors: true, onDone: onClose });
  // 勾选迁移时要先看到将迁走的笔数，预览成功前不能提交
  const blocked = !aliasId || !value.trim() || split.isPending || !!error || (move && !preview.isSuccess);
  const submit = () => !blocked && split.mutate({ name: value, moveTransactions: move }, { onError: (e) => { if (e instanceof ApiError && e.field === 'name') setError(e.message); } });
  return (
    <Dialog open={!!m} onOpenChange={(o) => !o && onClose()}>
      {/* 桌面上顶边固定在按约 386px 高居中的位置（与合并弹窗同一做法），字段报错出现时只往下长，弹窗不上下跳 */}
      <DialogContent data-split-dialog className="md:top-[max(24px,calc(50dvh-193px))] md:max-h-[calc(100dvh-max(24px,calc(50dvh-193px))-12px)] md:translate-y-0">
        <form className="contents" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <DialogHeader>
            <DialogTitle className="pr-10">{mt.splitTitle(m?.name ?? '')}</DialogTitle>
            <DialogDescription>{mt.splitLead}</DialogDescription>
          </DialogHeader>
          <Field label={mt.splitAlias} htmlFor="split-alias">
            <Select id="split-alias" value={aliasId} onValueChange={(v) => { setAliasId(v); setError(undefined); }} items={(m?.aliases ?? []).map((a) => ({ value: a.id, label: a.alias }))} />
          </Field>
          <Field label={mt.splitName} htmlFor="split-name" error={error}>
            <Input id="split-name" value={value} onChange={(e) => { setName(e.target.value); setError(undefined); }}
              aria-invalid={!!error || undefined} />
          </Field>
          <label className="flex cursor-pointer items-start gap-2.5 text-[15px]">
            <Checkbox checked={move} onCheckedChange={setMove} className="mt-0.5" />
            <span className="min-w-0">
              <span className="num" aria-live="polite">{preview.isSuccess ? mt.splitMove(preview.data.txCount, preview.data.draftCount) : preview.isError ? mt.splitMoveUnknown : mt.splitMovePending}</span>
              {/* 弹窗玻璃底上 13px 的次要色对比不足 4.5:1，与合并弹窗一样加深一档 */}
              <span className="mt-0.5 block text-[13px] text-[color-mix(in_srgb,var(--text)_60%,var(--text-2))]">{mt.splitManual}</span>
            </span>
          </label>
          {move && preview.isError && (
            <div className="rounded-inner bg-inset">
              {/* 弹窗里收紧上下留白，桌面上出错时底部按钮仍在视口内 */}
              <ErrorState className="py-5" error={preview.error} title={mt.splitPreviewFailed} retryLabel={mt.splitPreviewRetry} onRetry={() => void preview.refetch()} />
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>{t.ui.common.cancel}</Button>
            <Button type="submit" disabled={blocked}><Split aria-hidden />{mt.splitDo}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** 浏览器本地日期（合并时间是 ISO 时间戳） */
const localDate = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** 「最近合并」：未撤销的可以撤销；撤销顺序不对时由服务端拒绝并提示先撤销更新的那次 */
function MergeHistory({ year }: { year: string | undefined }) {
  const q = useMerges();
  const undo = useLedgerAction((id: string) => api.post<Result>(`/api/merchant-merges/${id}/undo`));
  const items = q.data?.items ?? [];
  return (
    <Card data-merge-history>
      <CardTitle>{mt.history}</CardTitle>
      {q.isPending ? <SkeletonRows rows={2} /> : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : !items.length ? (
        <p className="py-4 text-center text-[14px] text-text-2">{mt.historyEmpty}</p>
      ) : (
        <ul className="grid gap-2">
          {items.map((h) => {
            const d = localDate(h.createdAt);
            return (
              <li key={h.id} data-merge={h.keepName} className="rounded-inner bg-inset p-3">
                <p className="text-[15px] font-medium break-words">{mt.historyItem(h.absorbed, h.keepName)}</p>
                <p className="num mt-0.5 text-[13px] text-text-2">{mt.lastDate(d, d.slice(0, 4) === year)} · {mt.historyDetail(h.txCount, h.aliasCount, h.ruleMoved)}</p>
                {h.undoneAt ? <StatusTag tone="neutral" label={mt.undone} className="mt-2" /> : (
                  <Button variant="secondary" size="sm" className="mt-2" disabled={undo.isPending} onClick={() => undo.mutate(h.id)}><Undo2 aria-hidden />{mt.undo}</Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-3 text-[13px] text-text-2">{mt.historyNote}</p>
    </Card>
  );
}

const rt = ct.rules;

/** 规则标签：每条规则可直接改分类（来源变手动）或删除；修改不回写已入账交易 */
function Rules({ source, onSource }: { source: Source; onSource: (v: Source) => void }) {
  const q = useRules();
  const cats = useCategories().data?.items ?? [];
  const year = useMe().data?.today.slice(0, 4);
  const all = q.data?.items ?? [];
  const shown = all.filter((r) => source === 'all' || r.source === source);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<CategoryRule | null>(null);
  const update = useLedgerAction((v: { id: string; categoryId: string }) => api.put<Result>(`/api/rules/${v.id}`, { categoryId: v.categoryId }));
  const del = useLedgerAction((id: string) => api.del<Result>(`/api/rules/${id}`), { onDone: () => setDeleting(null) });
  const addButton = <Button size="sm" onClick={() => setAdding(true)}><Plus aria-hidden />{rt.add}</Button>;
  return (
    <Card data-rules>
      <CardTitle extra={all.length > 0 && addButton}>{rt.title}</CardTitle>
      <p className="mb-3 text-[14px] text-text-2">{rt.lead}</p>
      {q.isPending ? <SkeletonRows rows={4} /> : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : !all.length ? (
        <EmptyState icon={Waypoints} title={rt.empty} lead={rt.emptyLead} action={addButton} />
      ) : (
        <>
          <Segmented className="mb-3" label={rt.sourceLabel} value={source} onChange={onSource}
            options={[{ value: 'all', label: rt.all(all.length) }, { value: 'learned', label: rt.learned }, { value: 'manual', label: rt.manual }]} />
          {!shown.length ? (
            <EmptyState icon={Waypoints} title={rt.emptyFiltered(source === 'learned' ? rt.learned : rt.manual)} action={<Button variant="secondary" onClick={() => onSource('all')}>{rt.showAll}</Button>} />
          ) : (
            <ul className="divide-y divide-sep">
              {shown.map((r) => (
                <li key={r.id} data-rule={r.merchantName} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 gap-y-2 py-3 md:grid-cols-[minmax(0,12rem)_minmax(0,18rem)_minmax(0,1fr)_auto] md:gap-x-3">
                  <span className="min-w-0 text-[16px] font-semibold break-words">{r.merchantName}</span>
                  <Select aria-label={rt.categoryOf(r.merchantName)} value={r.categoryId} disabled={update.isPending} className="max-md:order-last max-md:col-span-3"
                    onValueChange={(v) => update.mutate({ id: r.id, categoryId: v })} items={categoryItems(cats, { withParent: true })} />
                  <StatusTag tone={r.source === 'learned' ? 'accent' : 'neutral'} label={rt.tag(r.source, rt.date(r.learnedOn, r.learnedOn.slice(0, 4) === year))} className="justify-self-end" />
                  <Tooltip content={rt.del(r.merchantName)}>
                    <Button variant="destructive" size="icon-sm" aria-label={rt.del(r.merchantName)} className="bg-transparent max-md:-my-2.5 max-md:-mr-2 max-md:size-11" onClick={() => setDeleting(r)}>
                      <Trash2 aria-hidden />
                    </Button>
                  </Tooltip>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-[13px] text-text-2">{rt.note}</p>
        </>
      )}
      <AddRuleDialog key={adding ? 'open' : 'closed'} open={adding} cats={cats} rules={all} onClose={() => setAdding(false)} />
      <ConfirmDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)} title={rt.deleteTitle(deleting?.merchantName ?? '')} body={rt.deleteBody} confirmLabel={t.ui.common.delete}
        busy={del.isPending} onConfirm={() => deleting && del.mutate(deleting.id)} />
    </Card>
  );
}

/** 新建规则：商户已有规则时服务端拒绝，原因显示在商户下拉下方 */
function AddRuleDialog({ open, cats, rules, onClose }: { open: boolean; cats: Category[]; rules: CategoryRule[]; onClose: () => void }) {
  const merchants = [...(useMerchants().data?.items ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  const [merchantId, setMerchantId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [errors, setErrors] = useState<{ merchantId?: string; categoryId?: string }>({});
  const has = new Set(rules.map((r) => r.merchantId));
  const add = useLedgerAction(() => api.post<Result>('/api/rules', { merchantId, categoryId }), { fieldErrors: true, onDone: onClose });
  const submit = () => add.mutate(undefined, { onError: (e) => { if (e instanceof ApiError && (e.field === 'merchantId' || e.field === 'categoryId')) setErrors({ [e.field]: e.message }); } });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-add-rule-dialog>
        <form className="contents" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <DialogHeader>
            <DialogTitle className="pr-10">{rt.addTitle}</DialogTitle>
            <DialogDescription>{rt.addLead}</DialogDescription>
          </DialogHeader>
          <Field label={rt.merchant} htmlFor="rule-merchant" error={errors.merchantId}>
            <Select id="rule-merchant" value={merchantId} invalid={!!errors.merchantId} onValueChange={(v) => { setMerchantId(v); setErrors({}); }}
              items={[{ value: '', label: rt.merchantPick, disabled: true }, ...merchants.map((m) => ({ value: m.id, label: has.has(m.id) ? rt.hasRule(m.name) : m.name }))]} />
          </Field>
          <Field label={rt.category} htmlFor="rule-category" error={errors.categoryId}>
            <Select id="rule-category" value={categoryId} invalid={!!errors.categoryId} onValueChange={(v) => { setCategoryId(v); setErrors({}); }}
              items={[{ value: '', label: rt.categoryPick, disabled: true }, ...categoryItems(cats)]} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>{t.ui.common.cancel}</Button>
            <Button type="submit" disabled={!merchantId || !categoryId || add.isPending}><Plus aria-hidden />{rt.save}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
