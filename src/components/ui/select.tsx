"use client"

import { Select as SelectPrimitive } from "@animate-ui/react/primitives/base-ui/select"
import { Select as BaseSelect } from "@base-ui/react/select"
import { reduced } from "@/lib/motion"
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react"
import { cn } from "cn"

export type SelectOption = { value: string; label: string; disabled?: boolean }
export type SelectGroup = { label: string; options: SelectOption[] }
export type SelectItems = (SelectOption | SelectGroup)[]

const isGroup = (x: SelectOption | SelectGroup): x is SelectGroup => "options" in x

/** 下拉选择：触发器样式同输入框，弹层为毛玻璃面板；值一律是字符串，'' 也是一个正常选项 */
function Select({
  value,
  onValueChange,
  items,
  id,
  className,
  invalid,
  disabled,
  placeholder,
  "aria-label": ariaLabel,
  "aria-describedby": ariaDescribedBy,
}: {
  value: string
  onValueChange: (value: string) => void
  items: SelectItems
  id?: string
  className?: string
  invalid?: boolean
  disabled?: boolean
  placeholder?: string
  "aria-label"?: string
  "aria-describedby"?: string
}) {
  const flat = items.flatMap((x) => (isGroup(x) ? x.options : [x]))
  const item = (o: SelectOption) => (
    <SelectPrimitive.Item
      key={o.value}
      value={o.value}
      disabled={o.disabled}
      className="relative flex min-h-9 cursor-default items-center gap-2 rounded-[9px] py-1.5 pr-8 pl-2.5 text-[15px] outline-none select-none data-disabled:text-text-2 data-highlighted:bg-fill"
    >
      <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator className="absolute right-2.5 flex text-accent-text">
        <CheckIcon className="size-4" aria-hidden />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  )
  return (
    <SelectPrimitive.Root
      items={flat}
      value={value}
      onValueChange={(v) => onValueChange(v ?? "")}
      disabled={disabled}
    >
      <SelectPrimitive.Trigger
        id={id}
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        aria-invalid={invalid || undefined}
        data-slot="select-trigger"
        className={cn(
          "flex h-11 w-full min-w-0 items-center justify-between gap-2 rounded-ctl border border-input bg-card px-3 text-left text-base outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 aria-invalid:border-warn data-disabled:opacity-50 data-popup-open:border-ring",
          className
        )}
      >
        {/* Animate UI 的选中值切换带模糊和位移、不看减少动效；减少动效时换成 Base UI 原样的值，直接切换 */}
        {reduced() ? <BaseSelect.Value className="min-w-0 truncate data-placeholder:text-text-2" placeholder={placeholder} />
          : <SelectPrimitive.Value className="min-w-0 truncate data-placeholder:text-text-2" placeholder={placeholder} />}
        <SelectPrimitive.Icon className="flex shrink-0 text-text-2">
          <ChevronsUpDownIcon className="size-4" aria-hidden />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Positioner className="isolate z-50 outline-none select-none" sideOffset={4} alignItemWithTrigger={false}>
          <SelectPrimitive.Popup
            data-slot="select-content"
            className="glass glass-pop max-h-(--available-height) min-w-(--anchor-width) origin-(--transform-origin) overflow-hidden rounded-2xl text-text shadow-pop hairline outline-none"
          >
            <SelectPrimitive.List className="max-h-[min(var(--available-height),360px)] scroll-py-1.5 overflow-y-auto p-1.5">
              {items.map((x) =>
                isGroup(x) ? (
                  <SelectPrimitive.Group key={`g:${x.label}`} className="not-first:mt-1">
                    <SelectPrimitive.GroupLabel data-slot="select-group-label" className="px-2.5 pt-1.5 pb-1 text-[12px] font-medium text-text-2">{x.label}</SelectPrimitive.GroupLabel>
                    {x.options.map(item)}
                  </SelectPrimitive.Group>
                ) : (
                  item(x)
                )
              )}
            </SelectPrimitive.List>
          </SelectPrimitive.Popup>
        </SelectPrimitive.Positioner>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}

export { Select }
