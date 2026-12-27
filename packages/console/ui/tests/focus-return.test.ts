import { createElement as h, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { focusOpener, returnFocus, useFocusReturn } from '../client/components/ui/focus-return.js';

/** Just enough of a DOM: a focused element, ids and `[role="menu"]` ancestors. */
function fakeDocument() {
  const byId = new Map<string, object>();
  const doc = { body: { closest: () => null }, activeElement: null as unknown, getElementById: (id: string) => byId.get(id) ?? null };
  doc.activeElement = doc.body;
  const element = ({ id, menu, focusable = true }: { id?: string; menu?: object; focusable?: boolean } = {}) => {
    const node = {
      isConnected: true,
      closest: () => menu ?? null,
      focus: vi.fn(() => { if (focusable) doc.activeElement = node; }),
    };
    if (id) byId.set(id, node);
    return node as unknown as HTMLElement & { isConnected: boolean };
  };
  const menuOf = (triggerId: string) => ({ getAttribute: () => triggerId, contains: () => false });
  return { doc: doc as unknown as Document & { activeElement: unknown }, element, menuOf };
}

const closeEvent = () => new Event('close', { cancelable: true });

describe('focusOpener', () => {
  it('is the focused element, and nothing when the page has no focus', () => {
    const { doc, element } = fakeDocument();
    expect(focusOpener(doc)).toBeNull();
    const button = element();
    button.focus();
    expect(focusOpener(doc)).toBe(button);
  });

  it('is the button of the outermost menu for an item of a submenu', () => {
    const { doc, element, menuOf } = fakeDocument();
    const more = element({ id: 'more' });
    element({ id: 'sub', menu: menuOf('more') });
    element({ menu: menuOf('sub') }).focus();
    expect(focusOpener(doc)).toBe(more);
  });
});

describe('returnFocus', () => {
  it('focuses the opener and stops the Radix default', () => {
    const { doc, element } = fakeDocument();
    const button = element();
    const event = closeEvent();
    returnFocus(event, button, doc);
    expect(doc.activeElement).toBe(button);
    expect(event.defaultPrevented).toBe(true);
  });

  it('leaves the focus alone when the caller handled the event or already moved it', () => {
    const { doc, element } = fakeDocument();
    const button = element();
    const handled = closeEvent();
    handled.preventDefault();
    returnFocus(handled, button, doc);
    const input = element();
    input.focus();
    returnFocus(closeEvent(), button, doc);
    expect(button.focus).not.toHaveBeenCalled();
    expect(doc.activeElement).toBe(input);
  });

  it('keeps the Radix default when the opener is gone or cannot take the focus', () => {
    const { doc, element } = fakeDocument();
    const gone = element();
    gone.isConnected = false;
    for (const opener of [null, gone, element({ focusable: false })]) {
      const event = closeEvent();
      returnFocus(event, opener, doc);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(gone.focus).not.toHaveBeenCalled();
  });
});

describe('useFocusReturn', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('remembers the opener when the content renders and runs the caller\'s handler first', () => {
    const { doc, element } = fakeDocument();
    vi.stubGlobal('document', doc);
    const button = element();
    let close!: (event: Event) => void;
    const Content = ({ onClose }: { onClose?: (event: Event) => void }): ReactNode => {
      const { opener, onCloseAutoFocus } = useFocusReturn(onClose);
      close = onCloseAutoFocus;
      return opener;
    };
    const openAndClose = (onClose?: (event: Event) => void) => {
      button.focus();
      renderToString(h(Content, { onClose }));
      doc.activeElement = doc.body; // the closed content took the focus with it
      close(closeEvent());
      return doc.activeElement;
    };
    expect(openAndClose()).toBe(button);
    const custom = element();
    expect(openAndClose((event) => { event.preventDefault(); custom.focus(); })).toBe(custom);
  });
});
