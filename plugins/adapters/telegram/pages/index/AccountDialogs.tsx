import React, { useEffect, useId, useMemo, useState } from 'react';
import { AlertCircle, Check, Copy, KeyRound } from 'lucide-react';
import type { AdapterConsoleFieldView, AdapterConsoleStatus, PluginUiText } from '@zhin.js/client';
import {
  Alert,
  AlertDescription,
  Button,
  CodeText,
  ConfirmDialog,
  ContentStack,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Disclosure,
  FormField,
  Grid,
  InlineCode,
  Input,
  KeyValueList,
  Segmented,
  SelectField,
  StatusDot,
  Switch,
  WorkbenchDrawer,
} from '@zhin.js/console-ui';
import {
  DEFAULT_API_BASE_URL,
  DEFAULT_WEBHOOK_PATH,
  buildWebhookUrl,
  defaultPreviewOrigin,
  errorText,
  fieldText,
  generateWebhookSecretToken,
  type ConnectionTestResult,
  type TelegramAccountView,
  type TelegramMode,
} from './workbench.js';

export type AccountEditorMode =
  | { readonly open: false }
  | { readonly open: true; readonly kind: 'add'; readonly initialMode?: TelegramMode }
  | { readonly open: true; readonly kind: 'edit'; readonly account: TelegramAccountView };

export interface AccountEditorSubmitPayload {
  readonly kind: 'add' | 'update' | 'replace';
  readonly instanceId?: string;
  readonly id: string;
  readonly values: Record<string, string>;
  readonly autoStart?: boolean;
}

export interface AccountEditorDialogProps {
  readonly mode: AccountEditorMode;
  readonly status: AdapterConsoleStatus;
  readonly onClose: () => void;
  readonly onSubmit: (payload: AccountEditorSubmitPayload) => Promise<void>;
  readonly i18n: PluginUiText;
}

const MUTABLE_FIELDS = new Set([
  'token',
  'polling',
  'webhook.domain',
  'webhook.path',
  'webhook.secretToken',
  'streaming',
  'streamingIntervalMs',
  'apiBaseUrl',
  'commandPrefix',
]);

function isEnvReference(value: string | undefined): boolean {
  if (!value) return false;
  return /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/u.test(value.trim());
}

export function AccountEditorDialog({
  mode,
  status,
  onClose,
  onSubmit,
  i18n,
}: AccountEditorDialogProps) {
  const { locale, t } = i18n;
  const baseId = useId();
  const [accountId, setAccountId] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [initialValues, setInitialValues] = useState<Record<string, string>>({});
  const [touchedCommandPrefix, setTouchedCommandPrefix] = useState(false);
  const [autoStart, setAutoStart] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const fieldMap = useMemo(() => {
    const map = new Map<string, AdapterConsoleFieldView>();
    for (const f of status.fields ?? []) {
      map.set(f.key, f);
    }
    return map;
  }, [status.fields]);

  useEffect(() => {
    if (!mode.open) {
      setFormError(null);
      setSubmitting(false);
      setCopiedUrl(false);
      return;
    }
    setFormError(null);
    setSubmitting(false);
    setTouchedCommandPrefix(false);
    setCopiedUrl(false);

    if (mode.kind === 'add') {
      setAccountId('');
      setValues({ polling: mode.initialMode === 'webhook' ? 'false' : 'true' });
      setInitialValues({});
      setAutoStart(true);
    } else {
      const prefill: Record<string, string> = {};
      const src = mode.account.configuredValues ?? {};
      for (const field of status.fields ?? []) {
        const raw = src[field.key];
        if (field.secret || field.env) {
          if (isEnvReference(raw)) {
            prefill[field.key] = raw!;
          }
          continue;
        }
        if (Object.hasOwn(src, field.key)) {
          prefill[field.key] = raw ?? '';
        }
      }
      if (!prefill.polling) {
        prefill.polling = mode.account.mode === 'webhook' ? 'false' : 'true';
      }
      setAccountId(mode.account.id);
      setValues(prefill);
      setInitialValues(prefill);
      setAutoStart(false);
    }
  }, [mode, status.fields]);

  const isEdit = mode.open && mode.kind === 'edit';
  const originalId = isEdit ? mode.account.id : '';
  const trimmedId = accountId.trim();
  const identityChanged = isEdit && trimmedId !== '' && trimmedId !== originalId;

  const isPolling = values.polling !== 'false';
  const dialogWebhookPreview = buildWebhookUrl(
    values['webhook.domain'] || defaultPreviewOrigin(),
    values['webhook.path'] || DEFAULT_WEBHOOK_PATH,
  );

  const setFieldValue = (key: string, next: string) => {
    if (key === 'commandPrefix') setTouchedCommandPrefix(true);
    setValues((prev) => ({ ...prev, [key]: next }));
  };

  const handleCopyWebhook = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(dialogWebhookPreview);
        setCopiedUrl(true);
        setTimeout(() => setCopiedUrl(false), 2000);
      }
    } catch {
      // Clipboard API unavailable in restricted contexts.
    }
  };

  const handleGenerateSecret = () => {
    const generated = generateWebhookSecretToken(32);
    if (!generated) {
      setFormError(t('浏览器加密随机数不可用，请手动输入签名密钥'));
      return;
    }
    setFormError(null);
    setFieldValue('webhook.secretToken', generated);
  };

  const handleSave = async () => {
    if (!mode.open || submitting) return;
    setFormError(null);

    if (!trimmedId) {
      setFormError(t('账号 ID 不能为空'));
      return;
    }

    const targetKind: AccountEditorSubmitPayload['kind'] = !isEdit
      ? 'add'
      : identityChanged
        ? 'replace'
        : 'update';

    const tokenTrimmed = (values.token ?? '').trim();
    if (targetKind === 'add' || targetKind === 'replace') {
      if (!tokenTrimmed || tokenTrimmed === '••••••') {
        setFormError(t('Bot Token 不能为空'));
        return;
      }
    }

    const webhookDomainTrimmed = (values['webhook.domain'] ?? '').trim();
    if (!isPolling) {
      if (!webhookDomainTrimmed || !/^https?:\/\//iu.test(webhookDomainTrimmed)) {
        setFormError(t('Webhook 模式必须填写公网域名（以 http:// 或 https:// 开头）'));
        return;
      }
    }

    const apiBaseUrlTrimmed = (values.apiBaseUrl ?? '').trim();
    if (apiBaseUrlTrimmed && !/^https?:\/\//iu.test(apiBaseUrlTrimmed)) {
      setFormError(t('自定义 Bot API 地址需以 http:// 或 https:// 开头'));
      return;
    }

    const intervalRaw = (values.streamingIntervalMs ?? '').trim();
    if (intervalRaw) {
      const intervalNum = Number(intervalRaw);
      if (!Number.isInteger(intervalNum) || intervalNum < 0) {
        setFormError(t('流式刷新间隔必须是非负整数（毫秒）'));
        return;
      }
    }

    const submitValues: Record<string, string> = {};
    const keysToProcess = targetKind === 'update'
      ? [...MUTABLE_FIELDS]
      : [
          'token',
          'polling',
          'webhook.domain',
          'webhook.path',
          'webhook.secretToken',
          'streaming',
          'streamingIntervalMs',
          'apiBaseUrl',
          'commandPrefix',
        ];

    for (const key of keysToProcess) {
      const field = fieldMap.get(key);
      const rawVal = values[key] ?? '';
      const isPrefix = key === 'commandPrefix';
      const cleaned = isPrefix ? (rawVal.trim() === '' ? '' : rawVal) : rawVal.trim();

      if (key === 'streamingIntervalMs') {
        if (cleaned) submitValues[key] = cleaned;
        continue;
      }

      if (key === 'streaming') {
        if (cleaned === 'true' || cleaned === 'false') {
          submitValues[key] = cleaned;
        }
        continue;
      }

      if (field?.secret || field?.env || key === 'token' || key === 'webhook.secretToken') {
        if (cleaned && cleaned !== '••••••') {
          submitValues[key] = cleaned;
        }
        continue;
      }

      if (isPrefix) {
        const hadInitial = Object.hasOwn(initialValues, 'commandPrefix');
        if (cleaned !== '' || touchedCommandPrefix || hadInitial) {
          submitValues.commandPrefix = cleaned;
        }
        continue;
      }

      if (!cleaned) {
        if (
          targetKind === 'update' &&
          Object.hasOwn(initialValues, key) &&
          initialValues[key] !== ''
        ) {
          submitValues[key] = '';
        }
        continue;
      }

      submitValues[key] = cleaned;
    }

    setSubmitting(true);
    try {
      await onSubmit({
        kind: targetKind,
        ...(isEdit && mode.account.instanceId ? { instanceId: mode.account.instanceId } : {}),
        id: trimmedId,
        values: submitValues,
        ...(targetKind === 'add' ? { autoStart } : {}),
      });
      onClose();
    } catch (error) {
      setFormError(errorText(error, i18n));
    } finally {
      setSubmitting(false);
    }
  };

  const renderFieldLabel = (key: string, fallbackZh: string) =>
    fieldText(fieldMap.get(key), locale, 'label') || t(fallbackZh);

  return (
    <WorkbenchDrawer
      open={mode.open}
      size="wide"
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !submitting) onClose();
      }}
      title={isEdit ? t('编辑 Telegram 机器人') : t('新增 Telegram 机器人')}
      description={
        isEdit
          ? `${t('账号 ID')}: ${originalId}`
          : 'BotFather Token / Polling / HTTPS Webhook'
      }
      footer={(
        <>
          <Button
            type="button"
            variant="secondary"
            disabled={submitting}
            onClick={onClose}
            className="console-touch"
          >
            {t('取消')}
          </Button>
          <Button
            type="button"
            variant="primary"
            loading={submitting}
            disabled={submitting}
            onClick={() => void handleSave()}
            className="console-touch"
          >
            {identityChanged
              ? t('确认替换并保存')
              : isEdit
                ? t('保存更改')
                : autoStart
                  ? t('保存并启动')
                  : t('创建账号')}
          </Button>
        </>
      )}
    >
      <ContentStack gap="stack">
        {formError ? (
          <Alert variant="destructive" role="alert">
            <AlertCircle className="size-4" aria-hidden="true" />
            <AlertDescription>{formError}</AlertDescription>
          </Alert>
        ) : null}

        {identityChanged ? (
          <Alert variant="warning">
            <AlertCircle className="size-4" aria-hidden="true" />
            <AlertDescription>
              {t('检测到修改了账号 ID：保存将执行「替换账号」，请填写完整的 Bot Token，新实例不会继承旧会话状态')}
            </AlertDescription>
          </Alert>
        ) : null}

        <Grid min="16rem">
          <FormField label={t('账号 ID')} required htmlFor={`${baseId}-id`}>
            <Input
              id={`${baseId}-id`}
              value={accountId}
              placeholder="tg-main"
              disabled={submitting || (isEdit && !status.runtime?.canReplace)}
              onChange={(e) => setAccountId(e.target.value)}
            />
          </FormField>

          <FormField label={renderFieldLabel('polling', '长轮询模式 (Polling)')}>
            <Segmented
              aria-label={renderFieldLabel('polling', '长轮询模式 (Polling)')}
              value={isPolling ? 'polling' : 'webhook'}
              onValueChange={(next) =>
                setFieldValue('polling', next === 'webhook' ? 'false' : 'true')
              }
              options={[
                { value: 'polling', label: t('Polling 模式') },
                { value: 'webhook', label: t('Webhook 模式') },
              ]}
            />
          </FormField>
        </Grid>

        <Grid min="16rem">
          <FormField
            label={renderFieldLabel('token', 'Bot Token (机器人令牌)')}
            required={!isEdit || identityChanged}
            hint={
              isEdit
                ? t('留空保留原令牌；修改需通过 getMe 核验同一 Bot 身份，支持 ${ENV_VAR}')
                : fieldText(fieldMap.get('token'), locale, 'description')
            }
            htmlFor={`${baseId}-token`}
          >
            <Input
              id={`${baseId}-token`}
              type="password"
              autoComplete="off"
              value={values.token ?? ''}
              placeholder={isEdit ? '••••••' : '123456789:AAH...'}
              disabled={submitting}
              onChange={(e) => setFieldValue('token', e.target.value)}
            />
          </FormField>

          <FormField
            label={t('命令前缀')}
            hint={t('可选：配置命令前缀（如 /、!），留空继承全局默认；编辑时清空可设为无前缀')}
            htmlFor={`${baseId}-commandPrefix`}
          >
            <Input
              id={`${baseId}-commandPrefix`}
              value={values.commandPrefix ?? ''}
              placeholder="/ "
              disabled={submitting}
              onChange={(e) => setFieldValue('commandPrefix', e.target.value)}
            />
          </FormField>
        </Grid>

        {!isPolling ? (
          <div className="flex flex-col gap-3 rounded-sub border p-3">
            <Grid min="14rem">
              <FormField
                label={renderFieldLabel('webhook.domain', 'Webhook 公网域名')}
                required
                hint={fieldText(fieldMap.get('webhook.domain'), locale, 'description')}
                htmlFor={`${baseId}-webhookDomain`}
              >
                <Input
                  id={`${baseId}-webhookDomain`}
                  value={values['webhook.domain'] ?? ''}
                  placeholder="https://bot.example.com"
                  disabled={submitting}
                  onChange={(e) => setFieldValue('webhook.domain', e.target.value)}
                />
              </FormField>

              <FormField
                label={renderFieldLabel('webhook.path', 'Webhook 本地路由')}
                hint={fieldText(fieldMap.get('webhook.path'), locale, 'description')}
                htmlFor={`${baseId}-webhookPath`}
              >
                <Input
                  id={`${baseId}-webhookPath`}
                  value={values['webhook.path'] ?? ''}
                  placeholder={DEFAULT_WEBHOOK_PATH}
                  disabled={submitting}
                  onChange={(e) => setFieldValue('webhook.path', e.target.value)}
                />
              </FormField>
            </Grid>

            <FormField
              label={renderFieldLabel('webhook.secretToken', 'Webhook 签名密钥')}
              hint={
                isEdit
                  ? t('留空保留原签名密钥；支持填写 ${ENV_VAR} 引用环境变量')
                  : fieldText(fieldMap.get('webhook.secretToken'), locale, 'description')
              }
              htmlFor={`${baseId}-webhookSecretToken`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  id={`${baseId}-webhookSecretToken`}
                  type="password"
                  autoComplete="off"
                  className="min-w-0 flex-1"
                  value={values['webhook.secretToken'] ?? ''}
                  placeholder={isEdit ? '••••••' : 'X-Telegram-Bot-Api-Secret-Token'}
                  disabled={submitting}
                  onChange={(e) => setFieldValue('webhook.secretToken', e.target.value)}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={submitting}
                  onClick={handleGenerateSecret}
                  className="console-touch"
                >
                  <KeyRound className="size-4" aria-hidden="true" />
                  {t('生成随机密钥')}
                </Button>
              </div>
            </FormField>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-sub border p-2 bg-sunken">
              <CodeText className="min-w-0 flex-1 break-all">{dialogWebhookPreview}</CodeText>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void handleCopyWebhook()}
                className="console-touch"
              >
                {copiedUrl ? (
                  <>
                    <Check className="size-4" aria-hidden="true" />
                    {t('已复制')}
                  </>
                ) : (
                  <>
                    <Copy className="size-4" aria-hidden="true" />
                    {t('复制回调地址')}
                  </>
                )}
              </Button>
            </div>
          </div>
        ) : null}

        {!isEdit ? (
          <div className="flex items-center justify-between gap-4 rounded-sub border p-3">
            <label htmlFor={`${baseId}-autostart`} className="text-body font-medium cursor-pointer">
              {t('保存后立即启动连接')}
            </label>
            <Switch
              id={`${baseId}-autostart`}
              checked={autoStart}
              disabled={submitting}
              onCheckedChange={setAutoStart}
            />
          </div>
        ) : null}

        <Disclosure summary={t('流式草稿回复与自定义 API 反代（高级）')}>
          <div className="flex flex-col gap-4 pt-2">
            <Grid min="14rem">
              <FormField
                label={t('流式草稿回复 (streaming)')}
                hint={fieldText(fieldMap.get('streaming'), locale, 'description')}
                htmlFor={`${baseId}-streaming`}
              >
                <SelectField
                  id={`${baseId}-streaming`}
                  value={values.streaming ?? ''}
                  disabled={submitting}
                  onValueChange={(next) => setFieldValue('streaming', next)}
                  options={[
                    { value: '', label: t('继承默认 (开启)') },
                    { value: 'true', label: t('已开启') },
                    { value: 'false', label: t('已关闭') },
                  ]}
                />
              </FormField>

              <FormField
                label={t('流式刷新间隔 (ms)')}
                hint={fieldText(fieldMap.get('streamingIntervalMs'), locale, 'description')}
                htmlFor={`${baseId}-streamingIntervalMs`}
              >
                <Input
                  id={`${baseId}-streamingIntervalMs`}
                  type="number"
                  value={values.streamingIntervalMs ?? ''}
                  placeholder="500"
                  disabled={submitting}
                  onChange={(e) => setFieldValue('streamingIntervalMs', e.target.value)}
                />
              </FormField>

              <FormField
                label={t('自定义 Bot API 地址 (apiBaseUrl)')}
                hint={fieldText(fieldMap.get('apiBaseUrl'), locale, 'description')}
                htmlFor={`${baseId}-apiBaseUrl`}
                full
              >
                <Input
                  id={`${baseId}-apiBaseUrl`}
                  value={values.apiBaseUrl ?? ''}
                  placeholder={DEFAULT_API_BASE_URL}
                  disabled={submitting}
                  onChange={(e) => setFieldValue('apiBaseUrl', e.target.value)}
                />
              </FormField>

              {isPolling ? (
                <>
                  <FormField
                    label={renderFieldLabel('webhook.domain', 'Webhook 公网域名')}
                    hint={fieldText(fieldMap.get('webhook.domain'), locale, 'description')}
                    htmlFor={`${baseId}-webhookDomain-adv`}
                  >
                    <Input
                      id={`${baseId}-webhookDomain-adv`}
                      value={values['webhook.domain'] ?? ''}
                      placeholder="https://bot.example.com"
                      disabled={submitting}
                      onChange={(e) => setFieldValue('webhook.domain', e.target.value)}
                    />
                  </FormField>
                  <FormField
                    label={renderFieldLabel('webhook.path', 'Webhook 本地路由')}
                    hint={fieldText(fieldMap.get('webhook.path'), locale, 'description')}
                    htmlFor={`${baseId}-webhookPath-adv`}
                  >
                    <Input
                      id={`${baseId}-webhookPath-adv`}
                      value={values['webhook.path'] ?? ''}
                      placeholder={DEFAULT_WEBHOOK_PATH}
                      disabled={submitting}
                      onChange={(e) => setFieldValue('webhook.path', e.target.value)}
                    />
                  </FormField>
                </>
              ) : null}
            </Grid>
          </div>
        </Disclosure>
      </ContentStack>
    </WorkbenchDrawer>
  );
}

export interface DeleteAccountDialogProps {
  readonly target: TelegramAccountView | null;
  readonly onClose: () => void;
  readonly onConfirm: (account: TelegramAccountView) => Promise<void>;
  readonly i18n: PluginUiText;
}

export function DeleteAccountDialog({
  target,
  onClose,
  onConfirm,
  i18n,
}: DeleteAccountDialogProps) {
  const { t } = i18n;
  return (
    <ConfirmDialog
      open={target !== null}
      onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}
      variant="destructive"
      title={t('确认删除账号')}
      description={target ? t('确定删除 Telegram 机器人「{0}」？运行时会停止该实例并从配置清单移除。', target.id) : ''}
      confirmLabel={t('删除')}
      cancelLabel={t('取消')}
      onConfirm={async () => {
        if (target) await onConfirm(target);
      }}
    />
  );
}

export interface MigrationDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onConfirm: () => Promise<void>;
  readonly i18n: PluginUiText;
}

export function MigrationConfirmDialog({
  open,
  onClose,
  onConfirm,
  i18n,
}: MigrationDialogProps) {
  const { t } = i18n;
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}
      title={t('确认迁移旧配置账号')}
      description={t('首次在 Console 写操作需要把 zhin.config.yml 中的历史账号迁移到持久化账号目录；原身份与会话历史会保留。')}
      confirmLabel={t('确认迁移并继续')}
      cancelLabel={t('取消')}
      onConfirm={onConfirm}
    />
  );
}

export interface ConnectionTestDialogProps {
  readonly state: { readonly accountId: string; readonly result: ConnectionTestResult } | null;
  readonly onClose: () => void;
  readonly i18n: PluginUiText;
}

export function ConnectionTestDialog({
  state,
  onClose,
  i18n,
}: ConnectionTestDialogProps) {
  const { locale, t } = i18n;
  const result = state?.result;
  return (
    <Dialog open={state !== null} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {t('连接测试结果')}
            {state ? <InlineCode>{state.accountId}</InlineCode> : null}
          </DialogTitle>
        </DialogHeader>
        {result ? (
          <ContentStack gap="stack">
            <StatusDot tone={result.reachable || result.connected ? 'ok' : 'danger'}>
              {result.connected
                ? (locale === 'en' ? 'Connected' : '已连接在线')
                : result.reachable
                  ? (locale === 'en' ? 'Reachable' : '端口可达')
                  : (locale === 'en' ? 'Failed' : '测试失败')}
            </StatusDot>
            <KeyValueList
              columns={1}
              items={[
                { label: locale === 'en' ? 'Message' : '结果说明', value: result.message || result.status || '—' },
                ...(result.phase
                  ? [{ label: locale === 'en' ? 'Phase' : '运行阶段', value: result.phase }]
                  : []),
                ...(result.transportState
                  ? [{ label: locale === 'en' ? 'Transport' : '链路状态', value: result.transportState }]
                  : []),
                ...(result.latencyMs !== undefined
                  ? [{ label: locale === 'en' ? 'Latency' : '耗时', value: `${result.latencyMs} ms` }]
                  : []),
              ]}
            />
          </ContentStack>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="primary" onClick={onClose} className="console-touch">
            {t('关闭')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
