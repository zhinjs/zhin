import { useEffect, useId, useMemo, useState } from 'react';
import { Check, Copy, Eye, EyeOff, KeyRound, ShieldAlert, Sparkles } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  Button,
  CodeText,
  ContentStack,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Grid,
  Input,
  Segmented,
} from '@zhin.js/console-ui';
import { copyTextSafe, generateSecureToken, previewCallbackUrl } from './rpc.js';
import type { NapcatAccountFormValues, NapcatConnectionMode, NapcatEditorState } from './types.js';

export interface AccountDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly editor: NapcatEditorState | undefined;
  readonly idPattern?: string;
  readonly idHint?: string;
  readonly busy: boolean;
  readonly submitError?: string;
  readonly t: (zh: string, ...values: readonly (string | number)[]) => string;
  readonly onSubmit: (values: NapcatAccountFormValues, startAfterAdd: boolean) => Promise<void>;
}

const DEFAULT_VALUES: NapcatAccountFormValues = {
  id: '',
  connection: 'ws',
  url: 'ws://127.0.0.1:3001',
  path: '/napcat/ws',
  http_url: 'http://127.0.0.1:3000',
  post_path: '/napcat/event',
  access_token: '',
  reconnect_interval: '5000',
  heartbeat_interval: '30000',
  poll_interval: '30000',
  commandPrefix: '',
};

export function NapcatAccountDialog({
  open,
  onOpenChange,
  editor,
  idPattern,
  idHint,
  busy,
  submitError,
  t,
  onSubmit,
}: AccountDialogProps) {
  const baseId = useId();
  const [form, setForm] = useState<NapcatAccountFormValues>(DEFAULT_VALUES);
  const [localError, setLocalError] = useState<string | undefined>();
  const [showToken, setShowToken] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (open && editor) {
      setForm(editor.initialValues);
      setLocalError(undefined);
      setShowToken(false);
      setCopiedKey(null);
    }
  }, [open, editor]);

  const isEdit = editor?.mode === 'edit';
  const isReplace = Boolean(isEdit && editor && form.id.trim() !== editor.originalId);
  const combinedError = localError ?? submitError;

  const liveWssPreview = useMemo(() => previewCallbackUrl(form.path || '/napcat/ws', 'ws'), [form.path]);
  const liveHttpPostPreview = useMemo(() => previewCallbackUrl(form.post_path || '/napcat/event', 'http'), [form.post_path]);

  const setField = <K extends keyof NapcatAccountFormValues>(key: K, value: NapcatAccountFormValues[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setLocalError(undefined);
  };

  const handleCopy = async (key: string, value: string) => {
    if (await copyTextSafe(value)) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
    }
  };

  const handleGenerateToken = () => {
    try {
      const token = generateSecureToken(24);
      setField('access_token', token);
      setShowToken(true);
    } catch {
      setLocalError(t('当前浏览环境不支持加密随机数生成（crypto.getRandomValues）'));
    }
  };

  const validate = (): boolean => {
    const cleanId = form.id.trim();
    if (!cleanId) {
      setLocalError(t('账号 ID 不能为空'));
      return false;
    }
    if (idPattern) {
      try {
        const re = new RegExp(idPattern, 'u');
        if (!re.test(cleanId)) {
          setLocalError(idHint || t('账号 ID 格式不符合规范'));
          return false;
        }
      } catch {
        // ignore invalid pattern
      }
    }
    if (form.connection === 'ws' && !form.url.trim()) {
      setLocalError(t('正向 WS 模式必须填写 ws:// 或 wss:// 地址'));
      return false;
    }
    if (form.connection === 'wss' && !form.path.trim().startsWith('/')) {
      setLocalError(t('反向 WS 模式必须填写以 / 开头的挂载路径'));
      return false;
    }
    if (form.connection === 'http' && (!form.http_url.trim() || !form.post_path.trim().startsWith('/'))) {
      setLocalError(t('HTTP 模式必须填写 HTTP API 地址与 POST 上报路径'));
      return false;
    }
    if (isReplace && form.access_token.trim() === '••••••') {
      setLocalError(t('替换账号身份时不能提交遮蔽令牌，请重新填写或清空 Access Token'));
      return false;
    }
    for (const numText of [form.reconnect_interval, form.heartbeat_interval, form.poll_interval]) {
      if (numText.trim()) {
        const n = Number(numText.trim());
        if (!Number.isFinite(n) || n < 0) {
          setLocalError(t('重连 / 心跳 / 轮询间隔必须为非负整数'));
          return false;
        }
      }
    }
    setLocalError(undefined);
    return true;
  };

  const submitForm = async (startAfterAdd: boolean) => {
    if (busy || !validate()) return;
    await onSubmit({ ...form, id: form.id.trim() }, startAfterAdd);
  };

  const tokenCanCopy = Boolean(form.access_token.trim() && form.access_token.trim() !== '••••••');

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{isEdit ? t('编辑 NapCat 账号') : t('新增 NapCat 账号')}</DialogTitle>
          <DialogDescription>
            {t('填写接入模式、鉴权密钥与保活间隔，保存后按当前代次提交。')}
          </DialogDescription>
        </DialogHeader>

        <ContentStack gap="stack">
          {combinedError ? (
            <Alert variant="destructive">
              <AlertDescription>{combinedError}</AlertDescription>
            </Alert>
          ) : null}

          {isReplace ? (
            <Alert variant="warning">
              <ShieldAlert aria-hidden="true" />
              <AlertDescription>
                {t('修改账号 ID 将触发身份替换（endpoint-replace），请确认重填非遮蔽 Access Token（如有设置）。')}
              </AlertDescription>
            </Alert>
          ) : null}

          <FormField label={t('账号 ID')} htmlFor={`${baseId}-id`} required hint={idHint}>
            <Input
              id={`${baseId}-id`}
              value={form.id}
              onChange={(e) => setField('id', e.target.value)}
              placeholder={t('如：napcat-main（同实例内唯一）')}
              disabled={busy}
            />
          </FormField>

          <FormField label={t('连接模式')}>
            <Segmented<NapcatConnectionMode>
              aria-label={t('连接模式')}
              value={form.connection}
              onValueChange={(value) => setField('connection', value)}
              options={[
                { value: 'ws', label: t('正向 WS (ws)') },
                { value: 'wss', label: t('反向 WS (wss)') },
                { value: 'http', label: t('HTTP API (http)') },
              ]}
            />
          </FormField>

          {form.connection === 'ws' ? (
            <FormField label={t('正向 WebSocket 地址')} htmlFor={`${baseId}-url`} required>
              <Input
                id={`${baseId}-url`}
                value={form.url}
                onChange={(e) => setField('url', e.target.value)}
                placeholder="ws://127.0.0.1:3001"
                disabled={busy}
              />
            </FormField>
          ) : null}

          {form.connection === 'wss' ? (
            <ContentStack gap="tight">
              <FormField label={t('反向 WebSocket 挂载路径')} htmlFor={`${baseId}-path`} required>
                <Input
                  id={`${baseId}-path`}
                  value={form.path}
                  onChange={(e) => setField('path', e.target.value)}
                  placeholder="/napcat/ws"
                  disabled={busy}
                />
              </FormField>
              <div className="flex flex-wrap items-center justify-between gap-2 bg-sunken rounded-card p-3">
                <div className="min-w-0 flex-1 text-label">
                  <span className="text-muted-foreground">{t('实时回调地址预览：')}</span>
                  <CodeText>{liveWssPreview}</CodeText>
                </div>
                <Button
                  type="button"
                  variant="white"
                  size="sm"
                  onClick={() => void handleCopy('wss', liveWssPreview)}
                >
                  {copiedKey === 'wss' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                  {copiedKey === 'wss' ? t('已复制') : t('复制回调地址')}
                </Button>
              </div>
            </ContentStack>
          ) : null}

          {form.connection === 'http' ? (
            <ContentStack gap="tight">
              <Grid min="14rem">
                <FormField label={t('HTTP API 基址')} htmlFor={`${baseId}-http-url`} required>
                  <Input
                    id={`${baseId}-http-url`}
                    value={form.http_url}
                    onChange={(e) => setField('http_url', e.target.value)}
                    placeholder="http://127.0.0.1:3000"
                    disabled={busy}
                  />
                </FormField>
                <FormField label={t('HTTP POST 事件路径')} htmlFor={`${baseId}-post-path`} required>
                  <Input
                    id={`${baseId}-post-path`}
                    value={form.post_path}
                    onChange={(e) => setField('post_path', e.target.value)}
                    placeholder="/napcat/event"
                    disabled={busy}
                  />
                </FormField>
              </Grid>
              <div className="flex flex-wrap items-center justify-between gap-2 bg-sunken rounded-card p-3">
                <div className="min-w-0 flex-1 text-label">
                  <span className="text-muted-foreground">{t('实时回调地址预览：')}</span>
                  <CodeText>{liveHttpPostPreview}</CodeText>
                </div>
                <Button
                  type="button"
                  variant="white"
                  size="sm"
                  onClick={() => void handleCopy('http', liveHttpPostPreview)}
                >
                  {copiedKey === 'http' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                  {copiedKey === 'http' ? t('已复制') : t('复制回调地址')}
                </Button>
              </div>
            </ContentStack>
          ) : null}

          <FormField
            label={t('安全认证密钥（Access Token）')}
            htmlFor={`${baseId}-token`}
            hint={
              isEdit && editor?.hadToken
                ? t('留空保持原密钥；输入新令牌或 ${NAPCAT_TOKEN} 可覆盖')
                : t('可选，推荐通过随机生成按钮创建强密钥')
            }
          >
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1">
                <Input
                  id={`${baseId}-token`}
                  type={showToken ? 'text' : 'password'}
                  value={form.access_token}
                  onChange={(e) => setField('access_token', e.target.value)}
                  placeholder="${NAPCAT_TOKEN}"
                  disabled={busy}
                />
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                aria-label={showToken ? t('隐藏令牌') : t('显示令牌')}
                onClick={() => setShowToken((prev) => !prev)}
                disabled={busy}
              >
                {showToken ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleGenerateToken}
                disabled={busy}
              >
                <Sparkles aria-hidden="true" />
                {t('随机生成')}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void handleCopy('token', form.access_token)}
                disabled={busy || !tokenCanCopy}
              >
                {copiedKey === 'token' ? <Check aria-hidden="true" /> : <KeyRound aria-hidden="true" />}
                {copiedKey === 'token' ? t('已复制') : t('复制令牌')}
              </Button>
            </div>
          </FormField>

          <Grid min="10rem">
            {form.connection === 'ws' ? (
              <FormField label={t('重连间隔 (ms)')} htmlFor={`${baseId}-reconnect`}>
                <Input
                  id={`${baseId}-reconnect`}
                  type="number"
                  min={0}
                  value={form.reconnect_interval}
                  onChange={(e) => setField('reconnect_interval', e.target.value)}
                  placeholder="5000"
                  disabled={busy}
                />
              </FormField>
            ) : null}

            {form.connection !== 'http' ? (
              <FormField label={t('心跳间隔 (ms)')} htmlFor={`${baseId}-heartbeat`}>
                <Input
                  id={`${baseId}-heartbeat`}
                  type="number"
                  min={0}
                  value={form.heartbeat_interval}
                  onChange={(e) => setField('heartbeat_interval', e.target.value)}
                  placeholder="30000"
                  disabled={busy}
                />
              </FormField>
            ) : (
              <FormField label={t('轮询间隔 (ms)')} htmlFor={`${baseId}-poll`}>
                <Input
                  id={`${baseId}-poll`}
                  type="number"
                  min={0}
                  value={form.poll_interval}
                  onChange={(e) => setField('poll_interval', e.target.value)}
                  placeholder="30000"
                  disabled={busy}
                />
              </FormField>
            )}

            <FormField
              label={t('命令前缀')}
              htmlFor={`${baseId}-prefix`}
              hint={t('可用 / 或 # 限制触发命令前缀，留空不限制')}
            >
              <Input
                id={`${baseId}-prefix`}
                value={form.commandPrefix}
                onChange={(e) => setField('commandPrefix', e.target.value)}
                placeholder="/"
                disabled={busy}
              />
            </FormField>
          </Grid>
        </ContentStack>

        <DialogFooter>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            {t('取消')}
          </Button>
          <Button type="button" variant={isEdit ? 'primary' : 'outline'} loading={busy} onClick={() => void submitForm(false)}>
            {t('保存配置')}
          </Button>
          {!isEdit ? (
            <Button type="button" variant="primary" loading={busy} onClick={() => void submitForm(true)}>
              {t('保存并启动')}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
