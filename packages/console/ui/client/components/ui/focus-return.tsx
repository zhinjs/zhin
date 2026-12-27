import { useCallback, useRef, useState, type ReactElement, type RefObject } from "react"

/**
 * The element to give the focus back to when a dialog closes: the focused one, or, for a menu item
 * (which is gone by then), the button that opened the menu. Radix names that button in the menu's
 * `aria-labelledby`; a submenu names its item in the parent menu, hence the loop.
 */
export function focusOpener(doc: Document): HTMLElement | null {
  let element = doc.activeElement as HTMLElement | null
  for (let menu = element?.closest('[role="menu"]'); menu; menu = element?.closest('[role="menu"]')) {
    const trigger = doc.getElementById(menu.getAttribute("aria-labelledby") ?? "")
    if (!trigger || menu.contains(trigger)) break
    element = trigger
  }
  return element === doc.body ? null : element
}

/**
 * Gives the focus back to `opener`, unless the caller handled the event or already moved the focus
 * elsewhere. The event is only prevented when the opener took the focus; otherwise Radix goes on
 * with its own default (`DialogTrigger`).
 */
export function returnFocus(event: Event, opener: HTMLElement | null, doc: Document): void {
  if (event.defaultPrevented || !opener?.isConnected) return
  if (doc.activeElement && doc.activeElement !== doc.body) return
  opener.focus()
  if (doc.activeElement === opener) event.preventDefault()
}

/**
 * Modal Radix dialogs return the focus to their `DialogTrigger` only. One opened by an `open` state
 * has none and would drop the focus on `<body>`, so its content remembers the opener itself: render
 * `opener` as the first child of the content and pass it `onCloseAutoFocus`.
 */
export function useFocusReturn(onCloseAutoFocus?: (event: Event) => void) {
  const openerRef = useRef<HTMLElement | null>(null)
  return {
    opener: <RememberOpener openerRef={openerRef} />,
    onCloseAutoFocus: useCallback((event: Event) => {
      onCloseAutoFocus?.(event)
      returnFocus(event, openerRef.current, document)
    }, [onCloseAutoFocus]),
  }
}

/**
 * Mounted each time the content is. Reads the focus while rendering: once committed, `autoFocus`
 * fields have taken it and a closing menu may have left the DOM.
 */
function RememberOpener({ openerRef }: { openerRef: RefObject<HTMLElement | null> }): ReactElement | null {
  useState(() => { openerRef.current = typeof document === "undefined" ? null : focusOpener(document) })
  return null
}
