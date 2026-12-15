/**
 * 注入编辑器页面执行：等编辑器挂载，按适配器的 fill 定义填入标题、摘要、正文，填完读回来确认，
 * 并确认发布按钮在位。从不点击任何按钮。
 *
 * 在页面主环境（MAIN world）运行，才能拿到 CodeMirror 实例和公众号编辑器的 JSAPI。
 * 通过 chrome.scripting 注入，函数必须自包含，不能引用外部变量。
 *
 * @param fill 适配器的 fill 定义
 * @param content { title, summary, markdown, html, probe }
 * @param frameHint 编辑器所在 iframe 地址的特征串；当前 frame 不匹配就直接返回 null
 * @returns {Promise<null | { title, summary, body, publish, errors: string[] }>} 字段值：'ok' | 'missing' | 'failed' | 'skipped'
 */
export async function fillInPage(fill, content, frameHint) {
  const inFrame = window !== window.top;
  if (frameHint ? !location.href.includes(frameHint) : inFrame) return null;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (el) => !!el && el.getClientRects().length > 0;
  const waitFor = async (sel, timeout = 20_000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const el = document.querySelector(sel);
      if (el) return el;
      await sleep(250);
    }
    return null;
  };
  const errors = [];
  const norm = (s) => String(s ?? '').replace(/\s+/g, '');

  const setValue = (el, value) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const selectAllIn = async (el) => {
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    // ProseMirror / Draft.js 在 selectionchange 之后才同步选区。
    await sleep(80);
  };
  const weixinApi = (apiName, apiParam = {}) =>
    new Promise((resolve, reject) => {
      const api = window.__MP_Editor_JSAPI__;
      if (!api) return reject(new Error('找不到公众号编辑器 JSAPI'));
      api.invoke({ apiName, apiParam, sucCb: resolve, errCb: (e) => reject(new Error(JSON.stringify(e))) });
    });

  /** 写入一个目标，返回 'ok' | 'missing' | 'failed'。 */
  const write = async (target, value, kind) => {
    const el = await waitFor(target.sel, kind === 'body' ? 20_000 : 8_000);
    if (!el) return 'missing';
    try {
      switch (target.method) {
        case 'value':
          setValue(el, value.text);
          await sleep(50);
          return el.value === value.text ? 'ok' : 'failed';
        case 'codemirror': {
          const cm = el.CodeMirror ?? el.closest('.CodeMirror')?.CodeMirror;
          if (!cm) return 'failed';
          cm.setValue(value.text);
          return cm.getValue() === value.text ? 'ok' : 'failed';
        }
        case 'insert-text':
          await selectAllIn(el);
          document.execCommand('insertText', false, value.text);
          await sleep(200);
          return norm(el.innerText).includes(norm(value.text).slice(0, 30)) ? 'ok' : 'failed';
        case 'paste-html': {
          await selectAllIn(el);
          const data = new DataTransfer();
          data.setData('text/html', value.html);
          data.setData('text/plain', value.text);
          el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
          await sleep(500);
          return norm(el.innerText).includes(norm(value.probe)) ? 'ok' : 'failed';
        }
        case 'weixin-api': {
          for (let i = 0; i < 40; i++) {
            const ready = await weixinApi('mp_editor_get_isready').catch(() => null);
            if (ready?.isReady) break;
            await sleep(250);
          }
          await weixinApi('mp_editor_set_content', { content: value.html });
          await sleep(800);
          return norm(el.innerText).includes(norm(value.probe)) ? 'ok' : 'failed';
        }
        default:
          return 'failed';
      }
    } catch (error) {
      errors.push(`${kind}：${error instanceof Error ? error.message : String(error)}`);
      return 'failed';
    }
  };

  const result = { title: 'skipped', summary: 'skipped', body: 'skipped', publish: false, errors };
  // 正文先填：它决定编辑器挂没挂载好；标题框有时在正文编辑器之后才渲染。
  if (fill.body) result.body = await write(fill.body, { text: content.markdown, html: content.html, probe: content.probe }, 'body');
  if (fill.title) {
    const targets = Array.isArray(fill.title) ? fill.title : [fill.title];
    const states = [];
    for (const t of targets) states.push(await write(t, { text: content.title }, 'title'));
    result.title = states.includes('ok') ? 'ok' : states.includes('failed') ? 'failed' : 'missing';
  }
  if (fill.summary && content.summary) result.summary = await write(fill.summary, { text: content.summary }, 'summary');
  if (fill.publish) {
    result.publish = [...document.querySelectorAll('button, [role=button], a')].some(
      (el) => visible(el) && el.textContent.trim() === fill.publish,
    );
  }
  return result;
}
