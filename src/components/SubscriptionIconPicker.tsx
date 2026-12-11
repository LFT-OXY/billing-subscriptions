import { useEffect, useRef, useState } from 'react';
import { ImageUp, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Segmented, SubIcon } from '@/components/common';
import { api, ApiError, type Result } from '@/lib/api';
import { useLedgerAction } from '@/lib/queries';
import { t } from '@/lib/i18n';
import { cn } from 'cn';
import { parseSubscriptionIcon, SUBSCRIPTION_ICON_MAX_BYTES, SUBSCRIPTION_ICON_PRESETS, SUBSCRIPTION_ICON_TYPES } from '@shared/subscription-icons.ts';

const f = t.ui.subForm.icon;
type Mode = 'preset' | 'upload' | 'url';
// 旧版存下的 home、insurance 仍能显示，网格里只列新的语义键（避免同一图形出现两次），选中旧键时高亮对应的新键
const LEGACY: Record<string, string> = { home: 'semantic:home', insurance: 'semantic:insurance' };
const GRID = SUBSCRIPTION_ICON_PRESETS.filter((p) => !(p.key in LEGACY));

/**
 * 订阅图标的编辑状态：三种来源各自保留输入，当前来源决定要保存的 icon（切换来源即切换预览与保存值）。
 * 链接不合法时 icon 退回自动匹配，并给出 urlError，提交时据此拦下。
 * 库里无法解析的旧值原样保留在预设里：不动图标只改别的字段时照原值提交，服务端视为没变。
 */
export function useSubIconState(initial?: string) {
  const v = parseSubscriptionIcon(initial);
  const [mode, setMode] = useState<Mode>(v?.kind === 'upload' ? 'upload' : v?.kind === 'url' ? 'url' : 'preset');
  const [preset, setPreset] = useState(v?.kind === 'preset' ? v.key : v ? '' : initial!);
  const [upload, setUpload] = useState(v?.kind === 'upload' ? initial! : '');
  const [url, setUrl] = useState(v?.kind === 'url' ? initial!.slice('url:'.length) : '');
  const urlText = url.trim();
  const urlOk = !!urlText && parseSubscriptionIcon(`url:${urlText}`)?.kind === 'url';
  const urlError = !urlText || urlOk ? undefined : urlText.startsWith('https://') ? f.urlInvalid : f.httpsOnly;
  const icon = mode === 'preset' ? preset : mode === 'upload' ? upload : urlOk ? `url:${urlText}` : '';
  return { mode, setMode, preset, setPreset, upload, setUpload, url, setUrl, urlError, icon };
}
export type SubIconState = ReturnType<typeof useSubIconState>;

export function SubscriptionIconPicker({ state: s, name, categoryName, error, onUploading }: {
  state: SubIconState; name: string; categoryName?: string; error?: string; onUploading?: (busy: boolean) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploadError, setUploadError] = useState<string>();
  const [announce, setAnnounce] = useState('');
  // 报错显示在区块里（橙色），不弹轻提示；成功只经读屏播报
  const send = useLedgerAction((file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return api.post<Result<{ icon: string }>>('/api/subscription-icons', fd);
  }, { silent: true, fieldErrors: ['file'] });
  useEffect(() => onUploading?.(send.isPending), [send.isPending, onUploading]);
  const pickFile = (file: File | undefined) => {
    if (!file) return;
    // 超限在本机先挡下，省一次上传；类型只由服务端按文件内容判断
    if (file.size > SUBSCRIPTION_ICON_MAX_BYTES) return setUploadError(t.rule.iconTooLarge);
    setUploadError(undefined);
    send.mutate(file, {
      onSuccess: (r) => {
        s.setUpload((r as Result<{ icon: string }>).data!.icon);
        setAnnounce(f.uploadDone);
      },
      onError: (e) => setUploadError(e instanceof ApiError ? e.message : String(e)),
    });
  };
  const shownError = (s.mode === 'url' ? s.urlError : s.mode === 'upload' ? uploadError : undefined) ?? error;
  const presetLabel = SUBSCRIPTION_ICON_PRESETS.find((p) => p.key === s.preset)?.label;
  const caption = s.mode === 'preset' ? (presetLabel ?? `${f.auto} · ${f.autoHint}`)
    : s.mode === 'upload' ? (s.upload ? f.uploaded : f.noUpload)
      : s.url.trim() ? f.urlHint : f.urlEmpty;

  return (
    <div className="grid gap-3" data-sub-icon-picker>
      <div className="flex items-center gap-3">
        <SubIcon name={name} icon={s.icon} categoryName={categoryName} size={56} />
        <div className="grid min-w-0 flex-1 gap-1.5">
          <Segmented label={f.modes} value={s.mode} onChange={s.setMode} className="w-full max-md:[&>button]:min-h-11"
            options={[{ value: 'preset', label: f.preset }, { value: 'upload', label: f.upload }, { value: 'url', label: f.url }]} />
          <p className="truncate text-[13px] text-text-2" data-icon-caption>{caption}</p>
        </div>
      </div>

      {s.mode === 'preset' && (
        <div role="radiogroup" aria-label={f.preset} className="grid gap-2 rounded-inner bg-inset p-2.5">
          <IconChoice label={f.auto} selected={!s.preset} onSelect={() => s.setPreset('')} wide>
            <SubIcon name={name} icon="" categoryName={categoryName} size={36} />
            <span className="min-w-0 text-left">
              <span className="flex items-center gap-1 text-[14px] font-semibold"><Sparkles className="size-3.5 text-accent-text" aria-hidden />{f.auto}</span>
              <span className="block truncate text-[12px] text-text-2">{f.autoHint}</span>
            </span>
          </IconChoice>
          {(['brand', 'semantic'] as const).map((group) => (
            <div key={group} className="grid gap-1.5">
              <p className="px-0.5 text-[12px] font-semibold text-text-2">{group === 'brand' ? f.brand : f.semantic}</p>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(44px,1fr))] gap-1.5">
                {GRID.filter((p) => p.group === group).map((p) => (
                  <IconChoice key={p.key} label={p.label} selected={(LEGACY[s.preset] ?? s.preset) === p.key} onSelect={() => s.setPreset(p.key)}>
                    <SubIcon name={p.label} icon={p.key} size={36} />
                  </IconChoice>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {s.mode === 'upload' && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-inner bg-inset px-3 py-2.5">
          <input ref={fileRef} type="file" accept={SUBSCRIPTION_ICON_TYPES.join(',')} className="sr-only" tabIndex={-1} aria-hidden data-icon-file
            onChange={(e) => { pickFile(e.target.files?.[0]); e.target.value = ''; }} />
          <Button type="button" variant="secondary" disabled={send.isPending} onClick={() => fileRef.current?.click()}>
            <ImageUp aria-hidden />{send.isPending ? f.uploading : s.upload ? f.replace : f.pick}
          </Button>
          <span className="text-[13px] text-text-2">{f.uploadHint}</span>
          {shownError && <ErrorText className="basis-full">{shownError}</ErrorText>}
        </div>
      )}

      {s.mode === 'url' && (
        <Input type="url" inputMode="url" aria-label={f.url} placeholder={f.urlPh} value={s.url} onChange={(e) => s.setUrl(e.target.value)} aria-invalid={!!shownError} />
      )}

      {shownError && s.mode !== 'upload' && <ErrorText>{shownError}</ErrorText>}
      <p className="sr-only" role="status">{announce}</p>
    </div>
  );
}

// 与 Field 的报错同一写法：弹窗玻璃底上橙字加深一档
function ErrorText({ className, children }: { className?: string; children: React.ReactNode }) {
  return <p className={cn('text-[13px] font-medium text-warn-text in-data-[slot=dialog-content]:text-[color-mix(in_srgb,var(--warn-text)_85%,var(--text))]', className)} role="alert">{children}</p>;
}

function IconChoice({ label, selected, onSelect, wide, children }: { label: string; selected: boolean; onSelect: () => void; wide?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" role="radio" aria-checked={selected} aria-label={label} onClick={onSelect}
      className={cn('rounded-[14px] outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
        wide ? 'flex min-h-11 items-center gap-2.5 justify-self-start py-1 pr-3 pl-1' : 'grid size-11 place-items-center justify-self-center',
        selected ? 'bg-card ring-2 ring-accent-c shadow-[0_1px_3px_rgba(0,0,0,.12)]' : 'hover:bg-fill')}>
      {children}
    </button>
  );
}
