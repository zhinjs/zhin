import { useEffect, useId, useMemo, useState } from 'react';
import { Check, Copy, Eye, EyeOff, KeyRound, ShieldAlert, Sparkles } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  Button,
  Chip,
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
import type { Onebot12AccountFormValues, Onebot12ConnectionMode, Onebot12EditorState } from './types.js';

export interface AccountDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly editor: Onebot12EditorState | undefined;
  readonly idPattern?: string;
  readonly idHint?: string;
  readonly busy: boolean;
  readonly submitError?: string;
  readonly t: (zh: string, ...values: readonly (string | number)[]) => string;
  readonly onSubmit: (values: Onebot12AccountFormValues, startAfterAdd: boolean) => Promise<void>;
}

const DEFAULT_VALUES: Onebot12AccountFormValues = {
  id: '',
  platform: 'qq',
  userId: '',
  connection: 'ws',
  url: 'ws://127.0.0.1:6700',
  path: '/onebot/v12/ws',
  api_url: 'http://127.0.0.1:5700',
  access_token: '',
  reconnect_interval: '5000',
  heartbeat_interval: '30000',
  commandPrefix: '',
};

const PLATFORM_PRESETS = ['qq', 'wechat', 'telegram', 'onebot'] as const;

export function Onebot12AccountDialog({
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
  const [form, setForm] = useState<Onebot12AccountFormValues>(DEFAULT_VALUES);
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
  const isReplace = Boolean(
    isEdit
    && editor
    && (form.id.trim() !== editor.originalId
      || form.platform.trim() !== editor.originalPlatform
      || form.userId.trim() !== editor.originalUserId),
  );
  const combinedError = localError ?? submitError;

  const liveCallbackPreview = useMemo(
    () =>
      previewCallbackUrl(
        form.path || (form.connection === 'webhook' ? '/onebot/v12/webhook' : '/onebot/v12/ws'),
        form.connection === 'webhook' ? 'http' : 'ws',
      ),
    [form.path, form.connection],
  );

  const setField = <K extends keyof Onebot12AccountFormValues>(key: K, value: Onebot12AccountFormValues[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setLocalError(undefined);
  };

  const handleModeChange = (nextMode: Onebot12ConnectionMode) => {
    setForm((prev) => {
      const nextPath =
        nextMode === 'webhook' && (!prev.path || prev.path === '/onebot/v12/ws')
          ? '/onebot/v12/webhook'
          : nextMode === 'wss' && (!prev.path || prev.path === '/onebot/v12/webhook')
            ? '/onebot/v12/ws'
            : prev.path;
      return { ...prev, connection: nextMode, path: nextPath };
    });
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
    if (!form.platform.trim()) {
      setLocalError(t('所属平台（platform）不能为空'));
      return false;
    }
    if (!form.userId.trim()) {
      setLocalError(t('机器人用户 ID（userId）不能为空'));
      return false;
    }
    if (form.connection === 'ws' && !form.url.trim()) {
      setLocalError(t('正向 WS 模式必须填写 ws:// 或 wss:// 地址'));
      return false;
    }
    if (form.connection === 'wss' && !form.path.trim().startsWith('/')) {
      setLocalError(t('反向 WS 模式必须填写以 / 开头的挂载路径'));
      return false;
    }
    if (form.connection === 'webhook' && (!form.path.trim().startsWith('/') || !form.api_url.trim())) {
      setLocalError(t('Webhook 模式必须填写以 / 开头的回调路径与 HTTP Action 地址'));
      return false;
    }
    if (isReplace && form.access_token.trim() === '••••••') {
      setLocalError(t('替换账号身份时不能提交遮蔽令牌，请重新填写或清空 Access Token'));
      return false;
    }
    for (const numText of [form.reconnect_interval, form.heartbeat_interval]) {
      if (numText.trim()) {
        const n = Number(numText.trim());
        if (!Number.isFinite(n) || n < 0) {
          setLocalError(t('重连与心跳间隔必须为非负整数'));
          return false;
        }
      }
    }
    setLocalError(undefined);
    return true;
  };

  const submitForm = async (startAfterAdd: boolean) => {
    if (busy || !validate()) return;
    await onSubmit(
      {
        ...form,
        id: form.id.trim(),
        platform: form.platform.trim(),
        userId: form.userId.trim(),
      },
      startAfterAdd,
    );
  };

  const tokenCanCopy = Boolean(form.access_token.trim() && form.access_token.trim() !== '••••••');

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{isEdit ? t('编辑 OneBot 12 账号') : t('新增 OneBot 12 账号')}</DialogTitle>
          <DialogDescription>
            {t('OneBot 12 以（id · platform · userId）共同标识账号身份，保存按 CAS 版本锁提交。')}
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
                {t('检测到身份三元组（id / platform / userId）变化，保存将执行账号替换（endpoint-replace），请确认重填非遮蔽 Access Token（如有）。')}
              </AlertDescription>
            </Alert>
          ) : null}

          <FormField label={t('账号 ID')} htmlFor={`${baseId}-id`} required hint={idHint}>
            <Input
              id={`${baseId}-id`}
              value={form.id}
              onChange={(e) => setField('id', e.target.value)}
              placeholder={t('如：ob12-qq（同实例内唯一）')}
              disabled={busy}
            />
          </FormField>

          <Grid min="13rem">
            <FormField label={t('所属平台 (platform)')} htmlFor={`${baseId}-platform`} required>
              <ContentStack gap="tight">
                <Input
                  id={`${baseId}-platform`}
                  value={form.platform}
                  onChange={(e) => setField('platform', e.target.value)}
                  placeholder="qq / wechat / telegram"
                  disabled={busy}
                />
                <div className="flex flex-wrap items-center gap-1">
                  {PLATFORM_PRESETS.map((preset) => (
                    <Chip
                      key={preset}
                      pressed={form.platform.trim() === preset}
                      onPressedChange={() => setField('platform', preset)}
                      disabled={busy}
                    >
                      {preset}
                    </Chip>
                  ))}
                </div>
              </ContentStack>
            </FormField>

            <FormField
              label={t('机器人用户 ID (userId)')}
              htmlFor={`${baseId}-userId`}
              required
              hint={t('OneBot 12 事件中的 self.user_id')}
            >
              <Input
                id={`${baseId}-userId`}
                value={form.userId}
                onChange={(e) => setField('userId', e.target.value)}
                placeholder="123456789"
                disabled={busy}
              />
            </FormField>
          </Grid>

          <FormField label={t('连接模式')}>
            <Segmented<Onebot12ConnectionMode>
              aria-label={t('连接模式')}
              value={form.connection}
              onValueChange={handleModeChange}
              options={[
                { value: 'ws', label: t('正向 WS (ws)') },
                { value: 'wss', label: t('反向 WS (wss)') },
                { value: 'webhook', label: t('Webhook (webhook)') },
              ]}
            />
          </FormField>

          {form.connection === 'ws' ? (
            <FormField label={t('正向 WebSocket 地址')} htmlFor={`${baseId}-url`} required>
              <Input
                id={`${baseId}-url`}
                value={form.url}
                onChange={(e) => setField('url', e.target.value)}
                placeholder="ws://127.0.0.1:6700"
                disabled={busy}
              />
            </FormField>
          ) : null}

          {form.connection === 'wss' ? (
            <ContentStack gap="tight">
              <FormField label={t('反向 WebSocket 路径')} htmlFor={`${baseId}-path`} required>
                <Input
                  id={`${baseId}-path`}
                  value={form.path}
                  onChange={(e) => setField('path', e.target.value)}
                  placeholder="/onebot/v12/ws"
                  disabled={busy}
                />
              </FormField>
              <div className="flex flex-wrap items-center justify-between gap-2 bg-sunken rounded-card p-3">
                <div className="min-w-0 flex-1 text-label">
                  <span className="text-muted-foreground">{t('实时回调地址预览：')}</span>
                  <CodeText>{liveCallbackPreview}</CodeText>
                </div>
                <Button
                  type="button"
                  variant="white"
                  size="sm"
                  onClick={() => void handleCopy('cb', liveCallbackPreview)}
                >
                  {copiedKey === 'cb' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                  {copiedKey === 'cb' ? t('已复制') : t('复制回调地址')}
                </Button>
              </div>
            </ContentStack>
          ) : null}

          {form.connection === 'webhook' ? (
            <ContentStack gap="tight">
              <Grid min="14rem">
                <FormField label={t('Webhook 入站接收路径')} htmlFor={`${baseId}-wh-path`} required>
                  <Input
                    id={`${baseId}-wh-path`}
                    value={form.path}
                    onChange={(e) => setField('path', e.target.value)}
                    placeholder="/onebot/v12/webhook"
                    disabled={busy}
                  />
                </FormField>
                <FormField label={t('HTTP Action 出站地址')} htmlFor={`${baseId}-api-url`} required>
                  <Input
                    id={`${baseId}-api-url`}
                    value={form.api_url}
                    onChange={(e) => setField('api_url', e.target.value)}
                    placeholder="http://127.0.0.1:5700"
                    disabled={busy}
                  />
                </FormField>
              </Grid>
              <div className="flex flex-wrap items-center justify-between gap-2 bg-sunken rounded-card p-3">
                <div className="min-w-0 flex-1 text-label">
                  <span className="text-muted-foreground">{t('实时回调地址预览：')}</span>
                  <CodeText>{liveCallbackPreview}</CodeText>
                </div>
                <Button
                  type="button"
                  variant="white"
                  size="sm"
                  onClick={() => void handleCopy('cb', liveCallbackPreview)}
                >
                  {copiedKey === 'cb' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                  {copiedKey === 'cb' ? t('已复制') : t('复制回调地址')}
                </Button>
              </div>
            </ContentStack>
          ) : null}

          <FormField
            label={t('安全认证密钥（Access Token）')}
            htmlFor={`${baseId}-token`}
            hint={
              isEdit && editor?.hadToken
                ? t('留空保持原密钥；输入新令牌或 ${ONEBOT12_TOKEN} 可覆盖')
                : t('可选，推荐通过随机生成按钮创建')
            }
          >
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1">
                <Input
                  id={`${baseId}-token`}
                  type={showToken ? 'text' : 'password'}
                  value={form.access_token}
                  onChange={(e) => setField('access_token', e.target.value)}
                  placeholder="${ONEBOT12_TOKEN}"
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

            {form.connection !== 'webhook' ? (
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
            ) : null}

            <FormField
              label={t('命令前缀')}
              htmlFor={`${baseId}-prefix`}
              hint={t('可用 / 或 # 限制触发前缀，留空不限制')}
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
