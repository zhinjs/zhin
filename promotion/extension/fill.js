/**
 * 在编辑器页面里填入标题和正文，并确认发布按钮在不在；从不点击任何按钮。
 * 在页面主环境（MAIN world）运行，才能拿到 CodeMirror 实例；会注入每个 frame，
 * 在不含编辑器的 frame 里什么都找不到、原样返回。函数必须自包含。
 */
export function fillPost(fill, title, markdown, html) {
  const result = { title: false, body: false, publish: false };
  const visible = (el) => !!el && el.getClientRects().length > 0;
  const setValue = (el, value) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };

  let titleEl = fill?.title ? document.querySelector(fill.title) : null;
  if (!titleEl && fill?.title !== null) {
    titleEl = [...document.querySelectorAll('input:not([type=search]):not([type=hidden]), textarea')].find((el) => {
      const hint = `${el.placeholder ?? ''} ${el.getAttribute('aria-label') ?? ''} ${el.name ?? ''} ${el.className ?? ''}`;
      return /标题|title/i.test(hint) && !/search|搜索/i.test(hint) && visible(el);
    });
  }
  if (titleEl) {
    setValue(titleEl, title);
    result.title = true;
  }

  const body = fill?.body;
  const bodyEl = body ? document.querySelector(body.sel) : null;
  if (bodyEl) {
    try {
      if (body.kind === 'codemirror') {
        const cm = bodyEl.CodeMirror ?? bodyEl.closest('.CodeMirror')?.CodeMirror;
        if (cm) {
          cm.setValue(markdown);
          result.body = true;
        }
      } else if (body.kind === 'textarea') {
        setValue(bodyEl, markdown);
        result.body = true;
      } else if (body.kind === 'insert-text') {
        bodyEl.focus();
        document.execCommand('selectAll');
        result.body = document.execCommand('insertText', false, markdown);
      } else if (body.kind === 'paste-html') {
        bodyEl.focus();
        const data = new DataTransfer();
        data.setData('text/html', html);
        data.setData('text/plain', markdown);
        bodyEl.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
        result.body = true;
      }
    } catch (error) {
      result.bodyError = String(error);
    }
  }

  if (fill?.publish) {
    result.publish = [...document.querySelectorAll('button, [role=button]')].some(
      (el) => visible(el) && el.textContent.trim() === fill.publish,
    );
  }
  return result;
}
