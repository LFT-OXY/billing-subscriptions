"use client"

import { RadioGroup as RadioGroupPrimitive } from "@animate-ui/react/primitives/base-ui/radio-group"
import { Radio as RadioPrimitive } from "@animate-ui/react/primitives/base-ui/radio"
import { cn } from "cn"

function RadioGroup({ className, ...props }: React.ComponentProps<typeof RadioGroupPrimitive>) {
  return <RadioGroupPrimitive data-slot="radio-group" className={cn("grid gap-2", className)} {...props} />
}

/** 单选圆点：未选为空心圆，选中为蓝色描边加实心点；外面包 <label> 即可带上文字 */
function RadioGroupItem({ className, ...props }: RadioPrimitive.Root.Props) {
  return (
    <RadioPrimitive.Root
      data-slot="radio-group-item"
      className={cn(
        "inline-grid size-5 shrink-0 place-items-center rounded-full border-2 border-text-2/60 outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-c data-checked:border-accent-c data-disabled:cursor-not-allowed data-disabled:opacity-50",
        className
      )}
      {...props}
    >
      <RadioPrimitive.Indicator data-slot="radio-group-indicator" className="size-2.5 rounded-full bg-accent-c" />
    </RadioPrimitive.Root>
  )
}

export { RadioGroup, RadioGroupItem }
