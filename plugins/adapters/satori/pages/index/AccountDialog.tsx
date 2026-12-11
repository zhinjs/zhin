import { useEffect, useId, useMemo, useState } from 'react';
import { Copy, Check, Eye, EyeOff, KeyRound, Sparkles } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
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
  Input,
  SelectField,
} from '@zhin.js/console-ui';
import { useLocale } from '@zhin.js/client';
import type { SatoriAccountFormState, SatoriConnectionMode } from './types.js';
import {
  SATORI_PLATFORM_PRESETS,
  buildSatoriApiPreview,
  buildSatoriWebhookPreview,
  buildSatoriWsPreview,
  copyTextToClipboard,
  generateSatoriToken,
  isSatoriIdentityReplaced,
  validateAndBuildSatoriPayload,
} from './rpc.js';

const SATORI_DIALOG_EN: Readonly<Record<string, string>> = {
  '新增 Satori 连接': 'Add Satori Connection',
  '编辑 Satori 账号': 'Edit Satori Account',
  '填写 Satori 服务地址与登录身份（platform + userId），保存后可一键测试连通性。': 'Configure the Satori endpoint URL and login identity (platform + userId), then save and test connectivity.',
  '修改连接参数或切换传输模式；修改账号标识字段将自动执行安全替换。': 'Update transport settings or switch mode; changing identity fields safely replaces the account record.',
  '快速预设': 'Quick Presets',
  'WS 正向 (Chronocat)': 'WS Client (Chronocat)',
  'Webhook 回调模式': 'Webhook Ingress',
  '账号 ID': 'Account ID',
  '实例内唯一标识，也是 /scope/satori/<id> 的路由键': 'Unique bot key used in /scope/satori/<id> routes',
  '登录平台 (platform)': 'Platform ID',
  '选择常用平台或输入自定义标识': 'Choose a preset or enter a custom platform key',
  '机器人 User ID': 'Bot User ID',
  'Satori login.user.id，用于多平台登录精准过滤': 'Satori login.user.id for strict multi-login matching',
  '传输模式': 'Transport Mode',
  'WebSocket 正向连接 (ws)': 'Forward WebSocket (ws)',
  'Webhook HTTP POST 回调 (webhook)': 'Webhook HTTP POST (webhook)',
  'Satori 服务地址': 'Satori Base URL',
  'HTTP API 出站根地址（例如 http://127.0.0.1:5140）': 'Base URL for HTTP API calls (e.g. http://127.0.0.1:5140)',
  'Webhook 回调路径': 'Webhook Path',
  'Zhin HTTP Host 挂载的 POST 回调路由（例如 /satori/webhook）': 'POST ingress path mounted on Zhin HTTP Host',
  '心跳间隔 (ms)': 'Heartbeat Interval (ms)',
  'WS PING 保活周期，留空使用默认值 10000 毫秒': 'WebSocket PING interval; leave empty for default 10000 ms',
  'Satori Token': 'Bearer Token',
  '可使用 ${VAR} 引用环境变量或点击生成随机令牌': 'Supports ${VAR} env references or secure random generation',
  '生成令牌': 'Generate',
  '复制': 'Copy',
  '已复制': 'Copied',
  '命令前缀': 'Command Prefix',
  '留空表示不限制本账号指令前缀，不会继承全局默认': 'Leave empty for no prefix restriction on this account',
  '端点实时预览': 'Live Endpoint Preview',
  'HTTP API': 'HTTP API',
  'WS 事件流': 'WS Events',
  'Webhook 地址': 'Webhook URL',
  '请求头提示': 'Auth Headers',
  '身份替换提示': 'Identity Replacement Notice',
  '检测到 id、platform 或 userId 变更，保存时将调用 endpoint-replace 重建快照记录；若当前令牌仍为遮蔽符，请先重新填写真实令牌。': 'Changes to id, platform, or userId will run endpoint-replace; re-enter any masked token before saving.',
  '表单校验或提交失败': 'Validation or Submission Error',
  '首次迁移确认': 'Confirm initial migration',
  '同时把 zhin.config.yml 的历史账号迁入持久化快照存储（保留既有身份与记录）': 'Confirm migrating legacy zhin.config.yml accounts into persistent snapshot storage',
  '取消': 'Cancel',
  '保存并添加': 'Save Account',
  '保存修改': 'Save Changes',
  '执行账号替换': 'Replace Identity',
  '提交中…': 'Saving…',
};

export interface SatoriAccountDialogProps {
  readonly open: boolean;
  readonly initialForm: SatoriAccountFormState;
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

export function SatoriAccountDialog({
  open,
  initialForm,
  submitting,
  submitError,
  requiresMigrationConfirm,
  onOpenChange,
  onSubmit,
}: SatoriAccountDialogProps) {
  const { locale, t } = useLocale(SATORI_DIALOG_EN);
  const [form, setForm] = useState<SatoriAccountFormState>(initialForm);
  const [localError, setLocalError] = useState<string | null>(null);
  const [showToken, setShowToken] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmMigration, setConfirmMigration] = useState(false);

  const idInputId = useId();
  const platformInputId = useId();
  const userIdInputId = useId();
  const modeSelectId = useId();
  const baseUrlInputId = useId();
  const pathInputId = useId();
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

  const replacing = useMemo(() => isSatoriIdentityReplaced(form), [form]);
  const apiPreview = useMemo(() => buildSatoriApiPreview(form.baseUrl), [form.baseUrl]);
  const wsPreview = useMemo(() => buildSatoriWsPreview(form.baseUrl), [form.baseUrl]);
  const webhookPreview = useMemo(() => buildSatoriWebhookPreview(form.path), [form.path]);

  const activeError = localError || submitError;
  const isEnvToken = /^\$\{[A-Z0-9_]+\}$/u.test(form.token.trim());

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((current) => (current === key ? null : current)), 1800);
    }
  };

  const applyPreset = (mode: SatoriConnectionMode) => {
    setLocalError(null);
    if (mode === 'ws') {
      setForm((prev) => ({
        ...prev,
        connection: 'ws',
        baseUrl: prev.baseUrl.trim() || 'http://127.0.0.1:5140',
        heartbeatInterval: prev.heartbeatInterval.trim() || '10000',
      }));
      return;
    }
    setForm((prev) => ({
      ...prev,
      connection: 'webhook',
      baseUrl: prev.baseUrl.trim() || 'http://127.0.0.1:5140',
      path: prev.path.trim() || '/satori/webhook',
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

    const parsed = validateAndBuildSatoriPayload(form, locale);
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
            {form.mode === 'add' ? t('新增 Satori 连接') : t('编辑 Satori 账号')}
          </DialogTitle>
          <DialogDescription>
            {form.mode === 'add'
              ? t('填写 Satori 服务地址与登录身份（platform + userId），保存后可一键测试连通性。')
              : t('修改连接参数或切换传输模式；修改账号标识字段将自动执行安全替换。')}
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
                {t('检测到 id、platform 或 userId 变更，保存时将调用 endpoint-replace 重建快照记录；若当前令牌仍为遮蔽符，请先重新填写真实令牌。')}
              </AlertDescription>
            </Alert>
          ) : null}

          {form.mode === 'add' ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-label font-medium text-muted-foreground">{t('快速预设')}</span>
              <Chip
                tone={1}
                pressed={form.connection === 'ws'}
                onPressedChange={() => applyPreset('ws')}
              >
                {t('WS 正向 (Chronocat)')}
              </Chip>
              <Chip
                tone={2}
                pressed={form.connection === 'webhook'}
                onPressedChange={() => applyPreset('webhook')}
              >
                {t('Webhook 回调模式')}
              </Chip>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField
              label={t('账号 ID')}
              htmlFor={idInputId}
              hint={t('实例内唯一标识，也是 /scope/satori/<id> 的路由键')}
              required
            >
              <Input
                id={idInputId}
                value={form.id}
                disabled={submitting}
                placeholder="satori-qq-bot"
                onChange={(e) => setForm((prev) => ({ ...prev, id: e.target.value }))}
              />
            </FormField>

            <FormField
              label={t('传输模式')}
              htmlFor={modeSelectId}
            >
              <SelectField
                id={modeSelectId}
                value={form.connection}
                disabled={submitting}
                options={[
                  { value: 'ws', label: t('WebSocket 正向连接 (ws)') },
                  { value: 'webhook', label: t('Webhook HTTP POST 回调 (webhook)') },
                ]}
                onValueChange={(value) => applyPreset(value === 'webhook' ? 'webhook' : 'ws')}
              />
            </FormField>

            <FormField
              label={t('登录平台 (platform)')}
              htmlFor={platformInputId}
              hint={t('选择常用平台或输入自定义标识')}
              required
            >
              <ContentStack gap="tight">
                <Input
                  id={platformInputId}
                  value={form.platform}
                  disabled={submitting}
                  placeholder="chronocat"
                  onChange={(e) => setForm((prev) => ({ ...prev, platform: e.target.value }))}
                />
                <div className="flex flex-wrap gap-2">
                  {SATORI_PLATFORM_PRESETS.map((preset) => (
                    <Chip
                      key={preset}
                      pressed={form.platform === preset}
                      disabled={submitting}
                      onPressedChange={() => setForm((prev) => ({ ...prev, platform: preset }))}
                    >
                      {preset}
                    </Chip>
                  ))}
                </div>
              </ContentStack>
            </FormField>

            <FormField
              label={t('机器人 User ID')}
              htmlFor={userIdInputId}
              hint={t('Satori login.user.id，用于多平台登录精准过滤')}
              required
            >
              <Input
                id={userIdInputId}
                value={form.userId}
                disabled={submitting}
                placeholder="123456789"
                onChange={(e) => setForm((prev) => ({ ...prev, userId: e.target.value }))}
              />
            </FormField>

            <FormField
              label={t('Satori 服务地址')}
              htmlFor={baseUrlInputId}
              hint={t('HTTP API 出站根地址（例如 http://127.0.0.1:5140）')}
              required
              full
            >
              <Input
                id={baseUrlInputId}
                value={form.baseUrl}
                disabled={submitting}
                placeholder="http://127.0.0.1:5140"
                onChange={(e) => setForm((prev) => ({ ...prev, baseUrl: e.target.value }))}
              />
            </FormField>

            {form.connection === 'webhook' ? (
              <FormField
                label={t('Webhook 回调路径')}
                htmlFor={pathInputId}
                hint={t('Zhin HTTP Host 挂载的 POST 回调路由（例如 /satori/webhook）')}
                required
                full
              >
                <Input
                  id={pathInputId}
                  value={form.path}
                  disabled={submitting}
                  placeholder="/satori/webhook"
                  onChange={(e) => setForm((prev) => ({ ...prev, path: e.target.value }))}
                />
              </FormField>
            ) : (
              <FormField
                label={t('心跳间隔 (ms)')}
                htmlFor={heartbeatInputId}
                hint={t('WS PING 保活周期，留空使用默认值 10000 毫秒')}
              >
                <Input
                  id={heartbeatInputId}
                  inputMode="numeric"
                  value={form.heartbeatInterval}
                  disabled={submitting}
                  placeholder="10000"
                  onChange={(e) => setForm((prev) => ({ ...prev, heartbeatInterval: e.target.value }))}
                />
              </FormField>
            )}

            <FormField
              label={t('命令前缀')}
              htmlFor={prefixInputId}
              hint={t('留空表示不限制本账号指令前缀，不会继承全局默认')}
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
              label={t('Satori Token')}
              htmlFor={tokenInputId}
              hint={t('可使用 ${VAR} 引用环境变量或点击生成随机令牌')}
              full
            >
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1">
                  <Input
                    id={tokenInputId}
                    type={showToken || isEnvToken ? 'text' : 'password'}
                    value={form.token}
                    disabled={submitting}
                    placeholder="Bearer token / ${SATORI_TOKEN}"
                    onChange={(e) => setForm((prev) => ({ ...prev, token: e.target.value }))}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={submitting}
                  aria-label="Toggle token visibility"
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
                    const nextToken = generateSatoriToken(24);
                    setForm((prev) => ({ ...prev, token: nextToken }));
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
                  disabled={!form.token || form.token === '••••••'}
                  onClick={() => void handleCopy('token', form.token)}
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
                <Sparkles className="size-4 text-muted-foreground" aria-hidden="true" />
                <span className="text-label font-medium">{t('端点实时预览')}</span>
              </div>
              <Badge variant="outline">{form.connection.toUpperCase()}</Badge>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">{t('HTTP API')}</span>
                <div className="flex items-center gap-2 min-w-0 max-w-full">
                  <CodeText className="break-all">POST {apiPreview}</CodeText>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">
                  {form.connection === 'webhook' ? t('Webhook 地址') : t('WS 事件流')}
                </span>
                <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
                  <CodeText className="break-all">
                    {form.connection === 'webhook' ? webhookPreview : wsPreview}
                  </CodeText>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      void handleCopy(
                        'endpoint',
                        form.connection === 'webhook' ? webhookPreview : wsPreview,
                      )
                    }
                  >
                    {copiedKey === 'endpoint' ? <Check /> : <Copy />}
                    {copiedKey === 'endpoint' ? t('已复制') : t('复制')}
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">{t('请求头提示')}</span>
                <CodeText className="break-all">
                  Satori-Platform: {form.platform.trim() || '*'} / Satori-User-ID: {form.userId.trim() || '*'}
                </CodeText>
              </div>
            </div>
          </div>

          {requiresMigrationConfirm ? (
            <Alert variant="warning">
              <AlertTitle>{t('首次迁移确认')}</AlertTitle>
              <AlertDescription className="space-y-2">
                <p>{t('同时把 zhin.config.yml 的历史账号迁入持久化快照存储（保留既有身份与记录）')}</p>
                <div className="flex items-center gap-2">
                  <Chip
                    pressed={confirmMigration}
                    onPressedChange={setConfirmMigration}
                  >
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
