// 附件区：草稿、交易详情、订阅详情共用。图片显示缩略图，点开放大预览；PDF 显示文件名与大小，点击下载。没有附件时不渲染
import { useState } from 'react';
import { Download, FileText } from 'lucide-react';
import { cn } from 'cn';
import { Tooltip } from '@/components/ui/tooltip';
import { buttonVariants } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { t } from '@/lib/i18n';
import type { Attachment } from '@/lib/types';

const a = t.ui.attachments;
/** 附件大小等小字放在 --fill 底或弹窗玻璃底上，--text-2 不到 4.5:1，混入 15% 正文色加深一档（与 Field 报错同一做法） */
const SUBTLE = 'text-[color-mix(in_srgb,var(--text-2)_85%,var(--text))]';
const src = (x: Attachment, download = false) => `/api/attachments/${x.id}${download ? '?download=1' : ''}`;

export function Attachments({ items, className }: { items: Attachment[]; className?: string }) {
  const [open, setOpen] = useState<Attachment | null>(null);
  if (!items.length) return null;
  const images = items.filter((x) => x.mimeType !== 'application/pdf');
  const files = items.filter((x) => x.mimeType === 'application/pdf');
  return (
    <div data-attachments className={cn('grid gap-2', className)}>
      <p className={cn('num text-[13px] font-medium', SUBTLE)}>{a.title(items.length)}</p>
      {images.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {images.map((x) => (
            <li key={x.id}>
              <Tooltip content={x.fileName}>
              <button type="button" onClick={() => setOpen(x)} aria-label={a.preview(x.fileName)}
                className="block size-16 overflow-hidden rounded-ctl border border-sep bg-fill transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-c">
                <img src={src(x)} alt="" loading="lazy" className="size-full object-cover object-top" />
              </button>
              </Tooltip>
            </li>
          ))}
        </ul>
      )}
      {files.length > 0 && (
        <ul className="grid max-w-[420px] gap-1.5">
          {files.map((x) => (
            <li key={x.id}>
              <a href={src(x, true)} download={x.fileName} aria-label={a.downloadFile(x.fileName)}
                className="flex min-h-11 items-center gap-2.5 rounded-ctl bg-fill px-3 py-2 text-[14px] transition-opacity hover:opacity-85">
                <FileText className="size-5 shrink-0 text-text-2" aria-hidden />
                <span className="min-w-0 flex-1 truncate font-medium">{x.fileName}</span>
                <span className={cn('num shrink-0 text-[13px]', SUBTLE)}>{a.size(x.size)}</span>
                <Download className="size-4 shrink-0 text-accent-text" aria-hidden />
              </a>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        {/* 预览用不透明底：玻璃底在手机上会透出下面的底部标签栏 */}
        <DialogContent data-attachment-preview className="bg-card! md:max-w-[760px]">
          {open && (
            <>
              <DialogTitle className="truncate pr-10">{open.fileName}</DialogTitle>
              <img src={src(open)} alt={open.fileName} className="max-h-[70dvh] w-full rounded-inner bg-inset object-contain" />
              <div className="flex items-center justify-between gap-3">
                <span className={cn('num text-[14px]', SUBTLE)}>{a.size(open.size)}</span>
                <a href={src(open, true)} download={open.fileName} className={buttonVariants({ variant: 'secondary', className: 'max-md:h-11' })}><Download aria-hidden />{a.download}</a>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
