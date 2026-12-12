import { useEffect, useId, useMemo, useState } from 'react';
import { Check, Copy, Eye, EyeOff, KeyRound, Milk } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Chip,
  CodeText,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  SelectField,
} from '@zhin.js/console-ui';
import { useLocale } from '@zhin.js/client';
import type { MilkyAccountFormState, MilkyConnectionMode } from './types.js';
import {
  MILKY_CONNECTION_MODES,
  buildMilkyApiPreview,
  buildMilkyEventPreview,
  copyTextToClipboard,
  generateMilkyToken,
  isMilkyIdentityReplaced,
  validateAndBuildMilkyPayload,
} from './rpc.js';

const MILKY_DIALOG_EN: Readonly<Record<string, string>> = {
  '新增 Milky 连接': 'Add Milky Connection',
  '编辑 Milky 账号': 'Edit Milky Account',
  '填写 Milky HTTP 服务地址并选择事件接入方式，保存后可直接发起测试连接。': 'Configure the Milky HTTP API base URL and event transport, then save and test connectivity.',
  '修改接入模式或认证参数；变更账号 ID 将自动执行安全的身份替换。': 'Update transport settings or credentials; changing the account ID triggers safe identity replacement.',
  '传输模式': 'Transport Mode',
  '正向 WebSocket (ws)': 'Forward WebSocket (ws)',
  'SSE 事件流 (sse)': 'Server-Sent Events (sse)',
  'Webhook HTTP POST (webhook)': 'Webhook HTTP POST (webhook)',
  '反向 WebSocket (wss)': 'Reverse WebSocket (wss)',
  '账号 ID': 'Account ID',
  '实例内唯一标识，也是 /scope/milky/<id> 的会话键': 'Unique bot key used in /scope/milky/<id> routes',
  'Milky 服务地址': 'Milky Base URL',
  'HTTP API /api/{action} 出站根地址（例如 http://127.0.0.1:3000）': 'Base URL for outbound /api/{action} requests (e.g. http://127.0.0.1:3000)',
  '事件回调 / 反向 WS 路径': 'Webhook / Reverse WSS Path',
  'Zhin HTTP Host 挂载的入站路由（例如 /milky/event）': 'Ingress route mounted on Zhin HTTP Host (e.g. /milky/event)',
  '重连间隔 (ms)': 'Reconnect Interval (ms)',
  'WS / SSE 断线重连间隔，留空使用默认值 5000 毫秒': 'WS / SSE reconnect backoff; leave empty for 5000 ms',
  '心跳间隔 (ms)': 'Heartbeat Interval (ms)',
  'WS / 反向 WSS 心跳保活周期，留空使用默认值 30000 毫秒': 'WS / Reverse WSS PING interval; leave empty for 30000 ms',
  'Access Token': 'Access Token',
  '支持 ${VAR} 环境变量引用或一键生成高熵随机令牌': 'Supports ${VAR} references or high-entropy random generation',
  '生成令牌': 'Generate',
  '复制': 'Copy',
  '已复制': 'Copied',
  '命令前缀': 'Command Prefix',
  '留空提交将清空本账号前缀限制，不再继承全局默认值': 'Submitting empty clears prefix restrictions for this bot',
  '端点实时预览': 'Live Endpoint Preview',
  'HTTP 出站 API': 'Outbound API',
  '事件接入地址': 'Event Endpoint',
  '鉴权机制': 'Auth Header',
  '身份替换提示': 'Identity Replacement Notice',
  '检测到账号 ID 变更，保存时将调用 endpoint-replace 重建快照记录；若令牌仍为遮蔽符，请先重新填写真实值。': 'Account ID changed; endpoint-replace will recreate the snapshot record. Re-enter any masked token first.',
  '表单校验或提交失败': 'Validation or Submission Error',
  '首次迁移确认': 'Confirm initial migration',
  '同时把 zhin.config.yml 的历史账号迁入持久化快照存储（保留既有身份与记录）': 'Migrate legacy zhin.config.yml accounts into persistent snapshot storage',
  '取消': 'Cancel',
  '保存并添加': 'Save Account',
  '保存修改': 'Save Changes',
  '执行账号替换': 'Replace Identity',
  '提交中…': 'Saving…',
};

const MODE_LABELS: Readonly<Record<MilkyConnectionMode, { readonly zh: string; readonly en: string }>> = {
  ws: { zh: 'WS 正向', en: 'Forward WS' },
  sse: { zh: 'SSE 流', en: 'SSE Stream' },
  webhook: { zh: 'Webhook', en: 'Webhook' },
  wss: { zh: '反向 WSS', en: 'Reverse WSS' },
};

export interface MilkyAccountDialogProps {
  readonly open: boolean;
  readonly initialForm: MilkyAccountFormState;
  readonly submitting: boolean;
  readonly submitError: string | null;
  readonly requiresMigrationConfirm: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSubmit: (request: {
    readonly action: 'add' | 'update' | 'replace';
    readonly id: string;
    readonly values: Record<string, string>;
    readonly confirmMigration: boolean;
  }) => Promise<void>;
}

export function MilkyAccountDialog({
  open,
  initialForm,
  submitting,
  submitError,
  requiresMigrationConfirm,
  onOpenChange,
  onSubmit,
}: MilkyAccountDialogProps) {
  const { locale, t } = useLocale(MILKY_DIALOG_EN);
  const [form, setForm] = useState<MilkyAccountFormState>(initialForm);
  const [localError, setLocalError] = useState<string | null>(null);
  const [showToken, setShowToken] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmMigration, setConfirmMigration] = useState(false);

  const idInputId = useId();
  const modeSelectId = useId();
  const baseUrlInputId = useId();
  const pathInputId = useId();
  const reconnectInputId = useId();
  const heartbeatInputId = useId();
  const tokenInputId = useId();
  const prefixInputId = useId();

  useEffect(() => {
    if (open) {
      setForm(initialForm);
      setLocalError(null);
      setShowToken(false);
      setCopiedKey(null);
      setConfirmMigration(false);
    }
  }, [open, initialForm]);

  const replacing = useMemo(() => isMilkyIdentityReplaced(form), [form]);
  const apiPreview = useMemo(() => buildMilkyApiPreview(form.baseUrl), [form.baseUrl]);
  const eventPreview = useMemo(
    () => buildMilkyEventPreview(form.connection, form.baseUrl, form.path),
    [form.connection, form.baseUrl, form.path],
  );

  const activeError = localError || submitError;
  const isEnvToken = /^\$\{[A-Z0-9_]+\}$/u.test(form.accessToken.trim());
  const needsPath = form.connection === 'webhook' || form.connection === 'wss';
  const needsReconnect = form.connection === 'ws' || form.connection === 'sse';
  const needsHeartbeat = form.connection === 'ws' || form.connection === 'wss';

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((current) => (current === key ? null : current)), 1800);
    }
  };

  const applyMode = (nextMode: MilkyConnectionMode) => {
    setLocalError(null);
    setForm((prev) => ({
      ...prev,
      connection: nextMode,
      path: prev.path.trim() || '/milky/event',
      reconnectInterval: prev.reconnectInterval.trim() || '5000',
      heartbeatInterval: prev.heartbeatInterval.trim() || '30000',
    }));
  };

  const handleSubmit = async () => {
    setLocalError(null);
    if (requiresMigrationConfirm && !confirmMigration) {
      setLocalError(
        locale === 'en'
          ? 'Please confirm the initial migration notice below before saving.'
          : '请先勾选下方“首次迁移确认”，再提交账号变更。',
      );
      return;
    }

    const parsed = validateAndBuildMilkyPayload(form, locale);
    if (!parsed.ok) {
      setLocalError(parsed.error);
      return;
    }

    const action = form.mode === 'add' ? 'add' : parsed.replacing ? 'replace' : 'update';
    await onSubmit({
      action,
      id: parsed.id,
      values: parsed.values,
      confirmMigration,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {form.mode === 'add' ? t('新增 Milky 连接') : t('编辑 Milky 账号')}
          </DialogTitle>
          <DialogDescription>
            {form.mode === 'add'
              ? t('填写 Milky HTTP 服务地址并选择事件接入方式，保存后可直接发起测试连接。')
              : t('修改接入模式或认证参数；变更账号 ID 将自动执行安全的身份替换。')}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {activeError ? (
            <Alert variant="destructive">
              <AlertTitle>{t('表单校验或提交失败')}</AlertTitle>
              <AlertDescription>{activeError}</AlertDescription>
            </Alert>
          ) : null}

          {replacing ? (
            <Alert variant="warning">
              <AlertTitle>{t('身份替换提示')}</AlertTitle>
              <AlertDescription>
                {t('检测到账号 ID 变更，保存时将调用 endpoint-replace 重建快照记录；若令牌仍为遮蔽符，请先重新填写真实值。')}
              </AlertDescription>
            </Alert>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-label font-medium text-muted-foreground">{t('传输模式')}</span>
            {MILKY_CONNECTION_MODES.map((mode) => (
              <Chip
                key={mode}
                tone={mode === 'ws' ? 1 : mode === 'sse' ? 2 : mode === 'webhook' ? 3 : 4}
                pressed={form.connection === mode}
                disabled={submitting}
                onPressedChange={() => applyMode(mode)}
              >
                {locale === 'en' ? MODE_LABELS[mode].en : MODE_LABELS[mode].zh}
              </Chip>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField
              label={t('账号 ID')}
              htmlFor={idInputId}
              hint={t('实例内唯一标识，也是 /scope/milky/<id> 的会话键')}
              required
            >
              <Input
                id={idInputId}
                value={form.id}
                disabled={submitting}
                placeholder="milky-bot"
                onChange={(e) => setForm((prev) => ({ ...prev, id: e.target.value }))}
              />
            </FormField>

            <FormField label={t('传输模式')} htmlFor={modeSelectId}>
              <SelectField
                id={modeSelectId}
                value={form.connection}
                disabled={submitting}
                options={[
                  { value: 'ws', label: t('正向 WebSocket (ws)') },
                  { value: 'sse', label: t('SSE 事件流 (sse)') },
                  { value: 'webhook', label: t('Webhook HTTP POST (webhook)') },
                  { value: 'wss', label: t('反向 WebSocket (wss)') },
                ]}
                onValueChange={(value) => {
                  const mode = value === 'sse' || value === 'webhook' || value === 'wss' ? value : 'ws';
                  applyMode(mode);
                }}
              />
            </FormField>

            <FormField
              label={t('Milky 服务地址')}
              htmlFor={baseUrlInputId}
              hint={t('HTTP API /api/{action} 出站根地址（例如 http://127.0.0.1:3000）')}
              required
              full
            >
              <Input
                id={baseUrlInputId}
                value={form.baseUrl}
                disabled={submitting}
                placeholder="http://127.0.0.1:3000"
                onChange={(e) => setForm((prev) => ({ ...prev, baseUrl: e.target.value }))}
              />
            </FormField>

            {needsPath ? (
              <FormField
                label={t('事件回调 / 反向 WS 路径')}
                htmlFor={pathInputId}
                hint={t('Zhin HTTP Host 挂载的入站路由（例如 /milky/event）')}
                required
                full
              >
                <Input
                  id={pathInputId}
                  value={form.path}
                  disabled={submitting}
                  placeholder="/milky/event"
                  onChange={(e) => setForm((prev) => ({ ...prev, path: e.target.value }))}
                />
              </FormField>
            ) : null}

            {needsReconnect ? (
              <FormField
                label={t('重连间隔 (ms)')}
                htmlFor={reconnectInputId}
                hint={t('WS / SSE 断线重连间隔，留空使用默认值 5000 毫秒')}
              >
                <Input
                  id={reconnectInputId}
                  inputMode="numeric"
                  value={form.reconnectInterval}
                  disabled={submitting}
                  placeholder="5000"
                  onChange={(e) => setForm((prev) => ({ ...prev, reconnectInterval: e.target.value }))}
                />
              </FormField>
            ) : null}

            {needsHeartbeat ? (
              <FormField
                label={t('心跳间隔 (ms)')}
                htmlFor={heartbeatInputId}
                hint={t('WS / 反向 WSS 心跳保活周期，留空使用默认值 30000 毫秒')}
              >
                <Input
                  id={heartbeatInputId}
                  inputMode="numeric"
                  value={form.heartbeatInterval}
                  disabled={submitting}
                  placeholder="30000"
                  onChange={(e) => setForm((prev) => ({ ...prev, heartbeatInterval: e.target.value }))}
                />
              </FormField>
            ) : null}

            <FormField
              label={t('命令前缀')}
              htmlFor={prefixInputId}
              hint={t('留空提交将清空本账号前缀限制，不再继承全局默认值')}
              full={!needsReconnect && !needsHeartbeat}
            >
              <Input
                id={prefixInputId}
                value={form.commandPrefix}
                disabled={submitting}
                placeholder="/"
                onChange={(e) => setForm((prev) => ({ ...prev, commandPrefix: e.target.value }))}
              />
            </FormField>

            <FormField
              label={t('Access Token')}
              htmlFor={tokenInputId}
              hint={t('支持 ${VAR} 环境变量引用或一键生成高熵随机令牌')}
              full
            >
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1">
                  <Input
                    id={tokenInputId}
                    type={showToken || isEnvToken ? 'text' : 'password'}
                    value={form.accessToken}
                    disabled={submitting}
                    placeholder="Bearer token / ${MILKY_ACCESS_TOKEN}"
                    onChange={(e) => setForm((prev) => ({ ...prev, accessToken: e.target.value }))}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={submitting}
                  aria-label="Toggle access token visibility"
                  onClick={() => setShowToken((prev) => !prev)}
                >
                  {showToken ? <EyeOff /> : <Eye />}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={submitting}
                  onClick={() => {
                    const nextToken = generateMilkyToken(24);
                    setForm((prev) => ({ ...prev, accessToken: nextToken }));
                    setShowToken(true);
                  }}
                >
                  <KeyRound />
                  {t('生成令牌')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!form.accessToken || form.accessToken === '••••••'}
                  onClick={() => void handleCopy('token', form.accessToken)}
                >
                  {copiedKey === 'token' ? <Check /> : <Copy />}
                  {copiedKey === 'token' ? t('已复制') : t('复制')}
                </Button>
              </div>
            </FormField>
          </div>

          <div className="rounded-lg bg-sunken p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Milk className="size-4 text-muted-foreground" aria-hidden="true" />
                <span className="text-label font-medium">{t('端点实时预览')}</span>
              </div>
              <Badge variant="outline">{form.connection.toUpperCase()}</Badge>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">{t('HTTP 出站 API')}</span>
                <CodeText className="break-all">POST {apiPreview}</CodeText>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">{t('事件接入地址')}</span>
                <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
                  <CodeText className="break-all">{eventPreview}</CodeText>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void handleCopy('event', eventPreview)}
                  >
                    {copiedKey === 'event' ? <Check /> : <Copy />}
                    {copiedKey === 'event' ? t('已复制') : t('复制')}
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">{t('鉴权机制')}</span>
                <CodeText className="break-all">Authorization: Bearer &lt;token&gt; / ?access_token=</CodeText>
              </div>
            </div>
          </div>

          {requiresMigrationConfirm ? (
            <Alert variant="warning">
              <AlertTitle>{t('首次迁移确认')}</AlertTitle>
              <AlertDescription className="space-y-2">
                <p>{t('同时把 zhin.config.yml 的历史账号迁入持久化快照存储（保留既有身份与记录）')}</p>
                <div className="flex items-center gap-2">
                  <Chip pressed={confirmMigration} onPressedChange={setConfirmMigration}>
                    {confirmMigration ? <Check /> : null}
                    {t('首次迁移确认')}
                  </Chip>
                </div>
              </AlertDescription>
            </Alert>
          ) : null}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" disabled={submitting} onClick={() => onOpenChange(false)}>
            {t('取消')}
          </Button>
          <Button type="button" variant="primary" loading={submitting} onClick={() => void handleSubmit()}>
            {submitting
              ? t('提交中…')
              : form.mode === 'add'
                ? t('保存并添加')
                : replacing
                  ? t('执行账号替换')
                  : t('保存修改')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
