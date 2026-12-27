import { focusOpener, returnFocus } from '../client/components/ui/focus-return.js';

/** Just enough of a DOM: a focused element, ids and `[role="menu"]` ancestors. */
function fakeDocument() {
  const byId = new Map<string, object>();
  const dialogs: HTMLElement[] = [];
  const doc = { body: { closest: () => null }, activeElement: null as unknown, getElementById: (id: string) => byId.get(id) ?? null, querySelectorAll: () => dialogs };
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
  return { doc: doc as unknown as Document & { activeElement: unknown }, element, menuOf, dialogs };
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
    returnFocus(event, [button], doc);
    expect(doc.activeElement).toBe(button);
    expect(event.defaultPrevented).toBe(true);
  });

  it('leaves the focus alone when the caller handled the event or already moved it', () => {
    const { doc, element } = fakeDocument();
    const button = element();
    const handled = closeEvent();
    handled.preventDefault();
    returnFocus(handled, [button], doc);
    const input = element();
    input.focus();
    returnFocus(closeEvent(), [button], doc);
    expect(button.focus).not.toHaveBeenCalled();
    expect(doc.activeElement).toBe(input);
  });

  it('skips openers that are gone or cannot take the focus', () => {
    const { doc, element } = fakeDocument();
    const gone = element();
    gone.isConnected = false;
    const disabled = element({ focusable: false });
    const button = element();
    returnFocus(closeEvent(), [gone, disabled, button], doc);
    expect(doc.activeElement).toBe(button);
    expect(gone.focus).not.toHaveBeenCalled();
  });

  it('stays in a dialog that is still open', () => {
    const { doc, element, dialogs } = fakeDocument();
    const behind = element();
    const inside = element();
    const dialog = Object.assign(element(), { contains: (node: unknown) => node === inside });
    dialogs.push(dialog);
    returnFocus(closeEvent(), [behind, inside], doc);
    expect(doc.activeElement).toBe(inside);
    doc.activeElement = doc.body;
    const event = closeEvent();
    returnFocus(event, [behind], doc);
    expect(doc.activeElement).toBe(dialog);
    expect(event.defaultPrevented).toBe(true);
    expect(behind.focus).not.toHaveBeenCalled();
  });

  it('keeps the Radix default when no opener can take the focus', () => {
    const { doc, element } = fakeDocument();
    for (const openers of [[], [element({ focusable: false })]]) {
      const event = closeEvent();
      returnFocus(event, openers, doc);
      expect(event.defaultPrevented).toBe(false);
    }
  });
});
