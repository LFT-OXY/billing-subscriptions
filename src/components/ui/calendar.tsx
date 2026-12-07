"use client"

import * as React from "react"
import { DayPicker, type DateRange } from "react-day-picker"
import { zhCN } from "react-day-picker/locale"
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon, XIcon } from "lucide-react"
import { cn } from "cn"
import { t } from "@/lib/i18n"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

const c = t.ui.controls
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/

/** 'YYYY-MM-DD' → 本地日期；格式不对或日期不存在（2026-02-30）时返回 undefined */
export function parseISODate(s: string | undefined | null): Date | undefined {
  const m = s ? ISO.exec(s) : null
  if (!m) return undefined
  const d = new Date(+m[1], +m[2] - 1, +m[3])
  return d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3] ? d : undefined
}
export function toISODate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

/** 月历：react-day-picker，中文、周一开头，按设计令牌配色 */
function Calendar({ className, classNames, ...props }: React.ComponentProps<typeof DayPicker>) {
  return (
    <DayPicker
      locale={zhCN}
      weekStartsOn={1}
      showOutsideDays
      labels={{ labelPrevious: () => c.prevMonth, labelNext: () => c.nextMonth }}
      className={cn("num w-fit select-none", className)}
      classNames={{
        months: "relative",
        month: "grid gap-2",
        month_caption: "flex h-8 items-center px-2 text-[15px] font-semibold",
        nav: "absolute top-0 right-0 flex gap-1",
        button_previous: "grid size-8 place-items-center rounded-full text-accent-text hover:bg-fill disabled:opacity-40",
        button_next: "grid size-8 place-items-center rounded-full text-accent-text hover:bg-fill disabled:opacity-40",
        month_grid: "border-collapse",
        weekdays: "flex",
        weekday: "w-9 pb-1 text-center text-[12px] font-medium text-text-2",
        week: "flex",
        day: "group/day relative size-9 p-0 text-center text-[15px]",
        day_button: "relative mx-auto grid size-9 place-items-center rounded-full outline-none hover:bg-fill focus-visible:ring-2 focus-visible:ring-accent-c disabled:pointer-events-none",
        selected: "[&>button]:bg-accent-c [&>button]:font-semibold [&>button]:text-white [&>button]:hover:bg-accent-c [&>button]:after:!bg-white",
        // 今天：蓝字加粗，数字下方一个小圆点（不只靠颜色）；被选中时圆点变白
        today: "text-accent-text font-semibold [&>button]:after:absolute [&>button]:after:bottom-1 [&>button]:after:left-1/2 [&>button]:after:size-1 [&>button]:after:-translate-x-1/2 [&>button]:after:rounded-full [&>button]:after:bg-accent-c [&>button]:after:content-['']",
        outside: "text-text-2/60",
        disabled: "opacity-35",
        range_start: "rounded-l-full bg-accent-soft",
        range_end: "rounded-r-full bg-accent-soft",
        range_middle: "bg-accent-soft [&>button]:!bg-transparent [&>button]:!font-normal [&>button]:!text-text",
        hidden: "invisible",
        ...classNames,
      }}
      components={{
        Chevron: ({ orientation }) => (orientation === "left" ? <ChevronLeftIcon className="size-[18px]" aria-hidden /> : <ChevronRightIcon className="size-[18px]" aria-hidden />),
      }}
      {...props}
    />
  )
}

/**
 * 日期选择：可直接输入 'YYYY-MM-DD'，也可点右侧日历按钮从毛玻璃弹层里挑。
 * 输入到合法日期或清空时才回调 onChange；离开输入框时把没输完的内容恢复成当前值。
 */
function DatePicker({
  value,
  onChange,
  id,
  invalid,
  min,
  max,
  className,
  clearable,
  "aria-label": ariaLabel,
}: {
  value: string
  onChange: (value: string) => void
  id?: string
  invalid?: boolean
  min?: string
  max?: string
  className?: string
  clearable?: boolean
  "aria-label"?: string
}) {
  const [text, setText] = React.useState(value)
  const [open, setOpen] = React.useState(false)
  React.useEffect(() => setText(value), [value])
  const selected = parseISODate(value)
  const disabled = [...(parseISODate(min) ? [{ before: parseISODate(min)! }] : []), ...(parseISODate(max) ? [{ after: parseISODate(max)! }] : [])]
  return (
    <div data-slot="date-picker" className={cn("relative w-full min-w-0", className)}>
      <input
        id={id}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        inputMode="numeric"
        autoComplete="off"
        placeholder={c.datePlaceholder}
        value={text}
        onChange={(e) => {
          const v = e.target.value
          setText(v)
          if (v === "" || parseISODate(v)) onChange(v)
        }}
        onBlur={() => setText(value)}
        className="num h-11 w-full min-w-0 rounded-ctl border border-input bg-card pr-10 pl-3 text-base outline-none placeholder:text-text-2 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 aria-invalid:border-warn aria-invalid:ring-3 aria-invalid:ring-warn/20"
      />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          aria-label={c.pickDate}
          className="absolute top-1/2 right-1 grid size-9 -translate-y-1/2 place-items-center rounded-[8px] text-text-2 outline-none hover:bg-fill hover:text-text focus-visible:ring-2 focus-visible:ring-accent-c data-popup-open:text-accent-text"
        >
          <CalendarIcon className="size-[18px]" aria-hidden />
        </PopoverTrigger>
        <PopoverContent align="end" className="glass-pop w-auto p-3">
          <Calendar
            mode="single"
            selected={selected}
            defaultMonth={selected}
            disabled={disabled}
            onSelect={(d) => {
              if (!d) return
              onChange(toISODate(d))
              setOpen(false)
            }}
          />
          {clearable && value && (
            <button type="button" className="self-start px-1 text-[14px] font-medium text-accent-text hover:underline" onClick={() => { onChange(""); setOpen(false) }}>
              {c.clearDate}
            </button>
          )}
        </PopoverContent>
      </Popover>
    </div>
  )
}

/** 日期范围选择：一个按钮显示「开始 – 结束」，弹层里在同一张月历上点两下选出范围；可清除 */
function DateRangePicker({
  from,
  to,
  onChange,
  className,
  placeholder = c.rangePlaceholder,
  "aria-label": ariaLabel,
}: {
  from: string
  to: string
  onChange: (range: { from: string; to: string }) => void
  className?: string
  placeholder?: string
  "aria-label"?: string
}) {
  const [open, setOpen] = React.useState(false)
  const range: DateRange | undefined = from || to ? { from: parseISODate(from), to: parseISODate(to) } : undefined
  const label = from || to ? `${from || "…"}${c.rangeSep}${to || "…"}` : placeholder
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={ariaLabel}
        data-slot="date-range-picker"
        className={cn(
          "flex h-11 w-full min-w-0 items-center gap-2 rounded-ctl border border-input bg-card px-3 text-left text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 data-popup-open:border-ring",
          className
        )}
      >
        <CalendarIcon className="size-[18px] shrink-0 text-text-2" aria-hidden />
        <span className={cn("num min-w-0 flex-1 truncate", !(from || to) && "text-text-2")}>{label}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="glass-pop w-auto p-3">
        <Calendar
          mode="range"
          selected={range}
          defaultMonth={range?.from}
          onSelect={(r) => onChange({ from: r?.from ? toISODate(r.from) : "", to: r?.to ? toISODate(r.to) : "" })}
        />
        {(from || to) && (
          <button type="button" className="inline-flex items-center gap-1 self-start px-1 text-[14px] font-medium text-accent-text hover:underline" onClick={() => { onChange({ from: "", to: "" }); setOpen(false) }}>
            <XIcon className="size-3.5" aria-hidden />
            {c.clearDate}
          </button>
        )}
      </PopoverContent>
    </Popover>
  )
}

export { Calendar, DatePicker, DateRangePicker }
