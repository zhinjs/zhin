import { useCallback, useLayoutEffect, useRef, useState, type ReactElement, type RefObject } from "react"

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

/** The openers of the dialogs on the page, oldest first. */
const mounted: (readonly HTMLElement[])[] = []

/**
 * Gives the focus back to the first of `openers` that can take it, unless the caller handled the
 * event or already moved the focus elsewhere. The event is only prevented when an opener took the
 * focus; otherwise Radix goes on with its own default (`DialogTrigger`).
 */
export function returnFocus(event: Event, openers: readonly HTMLElement[], doc: Document): void {
  if (event.defaultPrevented) return
  if (doc.activeElement && doc.activeElement !== doc.body) return
  for (const opener of openers) {
    if (!opener.isConnected) continue
    opener.focus()
    if (doc.activeElement === opener) return event.preventDefault()
  }
}

/**
 * Modal Radix dialogs return the focus to their `DialogTrigger` only. One opened by an `open` state
 * has none and would drop the focus on `<body>`, so its content remembers the opener itself: render
 * `opener` as the first child of the content and pass it `onCloseAutoFocus`.
 */
export function useFocusReturn(onCloseAutoFocus?: (event: Event) => void) {
  const openersRef = useRef<readonly HTMLElement[]>([])
  return {
    opener: <RememberOpener openersRef={openersRef} />,
    onCloseAutoFocus: useCallback((event: Event) => {
      onCloseAutoFocus?.(event)
      returnFocus(event, openersRef.current, document)
    }, [onCloseAutoFocus]),
  }
}

/**
 * Mounted each time the content is. Reads the focus while rendering: once committed, `autoFocus`
 * fields have taken it and a closing menu may have left the DOM. A dialog that replaces another one
 * (create a token, then show it) also takes over its openers, as its own opener closes with it.
 */
function RememberOpener({ openersRef }: { openersRef: RefObject<readonly HTMLElement[]> }): ReactElement | null {
  const [openers] = useState(() => {
    const focused = typeof document === "undefined" ? null : focusOpener(document)
    return [...(focused ? [focused] : []), ...(mounted.at(-1) ?? [])]
  })
  useLayoutEffect(() => {
    openersRef.current = openers
    mounted.push(openers)
    return () => { mounted.splice(mounted.indexOf(openers), 1) }
  }, [openers, openersRef])
  return null
}
