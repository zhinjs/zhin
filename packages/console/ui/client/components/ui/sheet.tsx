import { ConsoleUiText } from '../../i18n/index.js'
import type * as React from "react"
import { forwardRef } from "react"
import * as Radix from "radix-ui"
import { cn } from '../../cn.js'
import { X } from "lucide-react"
import { CONSOLE_ICON_STROKE_WIDTH } from '../icon.js'
import { useFocusReturn } from './focus-return.js'

const SheetPrimitive = Radix.Dialog

const Sheet = SheetPrimitive.Root
const SheetTrigger = SheetPrimitive.Trigger
const SheetPortal = SheetPrimitive.Portal
const SheetClose = SheetPrimitive.Close

const SheetOverlay = forwardRef<
  React.ComponentRef<typeof SheetPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Overlay
    ref={ref}
    className={cn(
      "console-sheet-overlay",
      className
    )}
    {...props}
  />
))
SheetOverlay.displayName = "SheetOverlay"

export interface SheetContentProps extends React.ComponentPropsWithoutRef<typeof SheetPrimitive.Content> {
  side?: "right" | "left" | "bottom"
}

const SheetContent = forwardRef<
  React.ComponentRef<typeof SheetPrimitive.Content>,
  SheetContentProps
>(({ side = "right", className, children, onCloseAutoFocus, ...props }, ref) => {
  const focusReturn = useFocusReturn(onCloseAutoFocus)
  return (
    <SheetPortal>
      <SheetOverlay />
      <SheetPrimitive.Content
        ref={ref}
        data-side={side}
        data-slot="sheet"
        className={cn("console-sheet-content outline-none", className)}
        {...props}
        onCloseAutoFocus={focusReturn.onCloseAutoFocus}
      >
        {focusReturn.opener}
        {children}
        <SheetPrimitive.Close className="console-dialog-close console-touch disabled:pointer-events-none">
          <X strokeWidth={CONSOLE_ICON_STROKE_WIDTH} className="size-4" />
          <span className="sr-only"><ConsoleUiText id="dialog.close" /></span>
        </SheetPrimitive.Close>
      </SheetPrimitive.Content>
    </SheetPortal>
  )
})
SheetContent.displayName = "SheetContent"

const SheetHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("console-sheet-header", className)} {...props} />
)
SheetHeader.displayName = "SheetHeader"

const SheetBody = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("console-sheet-body", className)} {...props} />
)
SheetBody.displayName = "SheetBody"

const SheetFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("console-sheet-footer", className)} {...props} />
)
SheetFooter.displayName = "SheetFooter"

const SheetTitle = forwardRef<
  React.ComponentRef<typeof SheetPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Title>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Title
    ref={ref}
    className={cn("console-section-title", className)}
    {...props}
  />
))
SheetTitle.displayName = "SheetTitle"

const SheetDescription = forwardRef<
  React.ComponentRef<typeof SheetPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Description>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Description
    ref={ref}
    className={cn("text-body text-muted-foreground", className)}
    {...props}
  />
))
SheetDescription.displayName = "SheetDescription"

export {
  Sheet,
  SheetPortal,
  SheetOverlay,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetBody,
  SheetFooter,
  SheetTitle,
  SheetDescription,
}
