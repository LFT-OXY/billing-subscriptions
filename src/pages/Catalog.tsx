import { useState, type DragEvent } from 'react';
import { useSearchParams } from 'react-router';
import { ArrowDown, ArrowRightLeft, ArrowUp, ChevronDown, FolderTree, GripVertical, MoreHorizontal, Pencil, Plus, Store, Trash2, Waypoints } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Card, CardTitle, CategoryOptions, ConfirmDialog, EmptyState, ErrorState, Field, PageHeader, Segmented, Select, SkeletonRows } from '@/components/common';
import { api, ApiError, type Result } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useCategories, useLedgerAction } from '@/lib/queries';
import type { Category, CategoryUsage } from '@/lib/types';

const ct = t.ui.catalog;
type Tab = 'categories' | 'merchants' | 'rules';
type Kind = 'expense' | 'income';
const TABS: Tab[] = ['categories', 'merchants', 'rules'];

/** 「分类与商户」页：分类 / 商户 / 规则三个标签，标签与收支类型写在地址参数里 */
export function Catalog() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.includes(params.get('tab') as Tab) ? (params.get('tab') as Tab) : 'categories';
  const kind: Kind = params.get('kind') === 'income' ? 'income' : 'expense';
  const set = (next: Record<string, string>) => setParams({ ...Object.fromEntries(params), ...next }, { replace: true });
  return (
    <>
      <PageHeader title={ct.title} subtitle={ct.subtitle}
        actions={<Segmented label={ct.tabsLabel} value={tab} onChange={(v) => set({ tab: v })} options={TABS.map((v) => ({ value: v, label: ct.tabs[v] }))} />} />
      {tab === 'categories' && <Categories kind={kind} onKind={(k) => set({ kind: k })} />}
      {tab !== 'categories' && (
        // 商户、规则标签由后续工单交付
        <Card><EmptyState icon={tab === 'merchants' ? Store : Waypoints} title={ct.laterTitle(ct.tabs[tab])} lead={ct.laterLead} /></Card>
      )}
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
    <span draggable aria-label={ct.drag(c.name)} title={ct.drag(c.name)} className="grid h-6 w-3.5 shrink-0 cursor-grab place-items-center text-text-2 active:cursor-grabbing"
      onDragStart={(e) => {
        setDragging(c);
        e.dataTransfer.effectAllowed = 'move';
        const row = (e.currentTarget as HTMLElement).closest('[data-cat-row]');
        if (row) e.dataTransfer.setDragImage(row, 16, 16);
      }}
      onDragEnd={() => setDragging(null)}>
      <GripVertical className="size-3.5" aria-hidden />
    </span>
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
        <DropdownMenuTrigger aria-label={ct.more(c.name)} className="grid size-8 shrink-0 place-items-center rounded-full text-text-2 outline-none hover:bg-fill hover:text-text focus-visible:ring-3 focus-visible:ring-ring/50">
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
        <DialogHeader><DialogTitle className="pr-10 text-[19px] font-semibold">{ct.moveTitle(cat?.name ?? '')}</DialogTitle></DialogHeader>
        <Field label={ct.moveField} htmlFor="cat-move-to">
          <Select id="cat-move-to" value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="" disabled>{ct.movePick}</option>
            {tops.filter((p) => p.id !== cat?.parentId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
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
          <DialogTitle className="pr-10 text-[19px] font-semibold">{ct.migrateTitle(pending?.cat.name ?? '')}</DialogTitle>
          {pending?.usage && <DialogDescription className="num">{ct.migrateBody(pending.usage)}</DialogDescription>}
        </DialogHeader>
        <Field label={ct.migrateTo} htmlFor="cat-migrate-to">
          <Select id="cat-migrate-to" value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="" disabled>{ct.migratePick}</option>
            <CategoryOptions cats={targets} />
          </Select>
        </Field>
        <DialogFooter>
          <Button variant="secondary" onClick={close}>{t.ui.common.cancel}</Button>
          <Button variant="destructive" disabled={!to || busy} onClick={() => onConfirm(to)}>{ct.migrate}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
