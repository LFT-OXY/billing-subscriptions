"use client"

import * as React from "react"
import { Tooltip as TooltipPrimitive } from "@animate-ui/react/primitives/base-ui/tooltip"
import { cn } from "cn"

/**
 * 悬停提示：替代原生 title。children 必须是能接收 ref 与事件的单个元素，直接作为触发器渲染；
 * 禁用的按钮收不到指针事件，外面先包一层 <span>。content 为空时只渲染 children。
 */
function Tooltip({ content, children, side = "top", className }: { content?: React.ReactNode; children: React.ReactElement; side?: "top" | "bottom" | "left" | "right"; className?: string }) {
  if (!content) return children
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger render={children} />
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Positioner side={side} sideOffset={6} className="isolate z-50">
          <TooltipPrimitive.Popup
            data-slot="tooltip-content"
            className={cn("glass glass-pop max-w-72 origin-(--transform-origin) rounded-[10px] px-2.5 py-1.5 text-[13px] leading-snug text-text shadow-pop hairline", className)}
          >
            {content}
          </TooltipPrimitive.Popup>
        </TooltipPrimitive.Positioner>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  )
}

export { Tooltip }
