import React, { useEffect, useId, useMemo, useState } from 'react';
import { AlertCircle, Check, Copy } from 'lucide-react';
import type { AdapterConsoleFieldView, AdapterConsoleStatus, PluginUiText } from '@zhin.js/client';
import {
  Alert,
  AlertDescription,
  Button,
  CodeText,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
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
} from '@zhin.js/console-ui';
import {
  DEFAULT_WEBHOOK_PATH,
  buildWebhookUrl,
  defaultPreviewOrigin,
  errorText,
  fieldText,
  normalizeLogLevel,
  type ConnectionTestResult,
  type SlackAccountView,
} from './workbench.js';

export type AccountEditorMode =
  | { readonly open: false }
  | { readonly open: true; readonly kind: 'add' }
  | { readonly open: true; readonly kind: 'edit'; readonly account: SlackAccountView };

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
  'socketMode',
  'webhookPath',
  'clientPingTimeout',
  'streaming',
  'streamingIntervalMs',
  'logLevel',
  'webApiProxy.port',
  'streamProxy.port',
  'streamProxy.serverName',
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
      setValues({ socketMode: 'true', logLevel: 'warn' });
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
      if (!prefill.socketMode) {
        prefill.socketMode = mode.account.mode === 'http' ? 'false' : 'true';
      }
      prefill.logLevel = normalizeLogLevel(prefill.logLevel ?? mode.account.logLevel);
      setAccountId(mode.account.id);
      setValues(prefill);
      setInitialValues(prefill);
      setAutoStart(false);
    }
  }, [mode, status.fields]);

  const isEdit = mode.open && mode.kind === 'edit';
  const originalId = isEdit ? mode.account.id : '';
  const trimmedId = accountId.trim();

  const identityChanged = useMemo(() => {
    if (!isEdit) return false;
    if (trimmedId !== '' && trimmedId !== originalId) return true;
    const appTokenVal = (values.appToken ?? '').trim();
    const initAppToken = initialValues.appToken ?? '';
    if (appTokenVal !== '' && appTokenVal !== initAppToken) return true;
    if (initAppToken !== '' && appTokenVal === '') return true;
    const secretVal = (values.signingSecret ?? '').trim();
    const initSecret = initialValues.signingSecret ?? '';
    if (secretVal !== '' && secretVal !== initSecret) return true;
    if (initSecret !== '' && secretVal === '') return true;
    return false;
  }, [
    initialValues.appToken,
    initialValues.signingSecret,
    isEdit,
    originalId,
    trimmedId,
    values.appToken,
    values.signingSecret,
  ]);

  const isSocketMode = values.socketMode !== 'false';
  const dialogWebhookPreview = buildWebhookUrl(
    defaultPreviewOrigin(),
    values.webhookPath || DEFAULT_WEBHOOK_PATH,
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

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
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
    const appTokenTrimmed = (values.appToken ?? '').trim();
    const signingSecretTrimmed = (values.signingSecret ?? '').trim();

    if (targetKind === 'add' || targetKind === 'replace') {
      if (!tokenTrimmed || tokenTrimmed === '••••••') {
        setFormError(t('Bot User OAuth Token (xoxb-) 不能为空'));
        return;
      }
      if (isSocketMode && (!appTokenTrimmed || appTokenTrimmed === '••••••')) {
        setFormError(t('Socket Mode 必须填写 App-Level Token (xapp-)'));
        return;
      }
      if (!isSocketMode && (!signingSecretTrimmed || signingSecretTrimmed === '••••••')) {
        setFormError(t('HTTP Events 模式必须填写 Signing Secret'));
        return;
      }
    } else if (isEdit) {
      if (isSocketMode && !mode.account.appTokenDisplay && !appTokenTrimmed) {
        setFormError(t('Socket Mode 必须填写 App-Level Token (xapp-)'));
        return;
      }
      if (!isSocketMode && !mode.account.signingSecretDisplay && !signingSecretTrimmed) {
        setFormError(t('HTTP Events 模式必须填写 Signing Secret'));
        return;
      }
    }

    const pingRaw = (values.clientPingTimeout ?? '').trim();
    if (pingRaw) {
      const pingNum = Number(pingRaw);
      if (!Number.isInteger(pingNum) || pingNum <= 0) {
        setFormError(t('心跳超时时间必须是正整数（毫秒）'));
        return;
      }
    }

    const intervalRaw = (values.streamingIntervalMs ?? '').trim();
    if (intervalRaw) {
      const intervalNum = Number(intervalRaw);
      if (!Number.isInteger(intervalNum) || intervalNum < 0) {
        setFormError(t('流式刷新间隔必须是非负整数（毫秒）'));
        return;
      }
    }

    const webProxyPortRaw = (values['webApiProxy.port'] ?? '').trim();
    if (webProxyPortRaw) {
      const p = Number(webProxyPortRaw);
      if (!Number.isInteger(p) || p < 1 || p > 65535) {
        setFormError(t('代理端口必须是 1–65535 之间的整数'));
        return;
      }
    }

    const streamProxyPortRaw = (values['streamProxy.port'] ?? '').trim();
    const streamProxyHostRaw = (values['streamProxy.serverName'] ?? '').trim();
    if (streamProxyPortRaw) {
      const p = Number(streamProxyPortRaw);
      if (!Number.isInteger(p) || p < 1 || p > 65535) {
        setFormError(t('代理端口必须是 1–65535 之间的整数'));
        return;
      }
      if (!streamProxyHostRaw || /[\s/:@?#]/u.test(streamProxyHostRaw) || streamProxyHostRaw === 'slack.com') {
        setFormError(t('Socket Mode 代理须同时填写有效 TLS 主机名（不能为 slack.com 或含空白符）'));
        return;
      }
    } else if (streamProxyHostRaw && (/[\s/:@?#]/u.test(streamProxyHostRaw) || streamProxyHostRaw === 'slack.com')) {
      setFormError(t('Socket Mode 代理须同时填写有效 TLS 主机名（不能为 slack.com 或含空白符）'));
      return;
    }

    const submitValues: Record<string, string> = {};
    const keysToProcess = targetKind === 'update'
      ? [...MUTABLE_FIELDS]
      : [
          'token',
          'appToken',
          'signingSecret',
          'socketMode',
          'webhookPath',
          'clientPingTimeout',
          'streaming',
          'streamingIntervalMs',
          'logLevel',
          'webApiProxy.port',
          'streamProxy.port',
          'streamProxy.serverName',
          'commandPrefix',
        ];

    for (const key of keysToProcess) {
      const field = fieldMap.get(key);
      const rawVal = values[key] ?? '';
      const isPrefix = key === 'commandPrefix';
      const cleaned = isPrefix ? (rawVal.trim() === '' ? '' : rawVal) : rawVal.trim();

      if (key === 'clientPingTimeout' || key === 'streamingIntervalMs' || key === 'webApiProxy.port' || key === 'streamProxy.port') {
        if (cleaned) submitValues[key] = cleaned;
        continue;
      }

      if (key === 'streaming') {
        if (cleaned === 'true' || cleaned === 'false') {
          submitValues[key] = cleaned;
        }
        continue;
      }

      if (field?.secret || field?.env || key === 'token' || key === 'appToken' || key === 'signingSecret') {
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
    <Dialog open={mode.open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <DialogContent className="overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {isEdit ? t('编辑 Slack 应用') : t('新增 Slack 应用')}
          </DialogTitle>
          <DialogDescription>
            {t('Socket Mode（推荐，xapp- + xoxb-）')} / {t('Events API（HTTP 公网回调）')}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleFormSubmit(e)} className="space-y-4">
          {formError ? (
            <Alert variant="destructive">
              <AlertCircle className="size-4" aria-hidden="true" />
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}

          {identityChanged ? (
            <Alert variant="warning">
              <AlertCircle className="size-4" aria-hidden="true" />
              <AlertDescription>
                {t('检测到修改了账号身份或不可只读核验凭据（账号 ID / App Token / Signing Secret）：保存将执行「替换账号」，请填写当前模式所需的完整 Token 与密钥')}
              </AlertDescription>
            </Alert>
          ) : null}

          <Grid min="16rem">
            <FormField label={t('账号 ID')} required htmlFor={`${baseId}-id`}>
              <Input
                id={`${baseId}-id`}
                value={accountId}
                placeholder="slack-main"
                disabled={isEdit && !status.runtime?.canReplace}
                onChange={(e) => setAccountId(e.target.value)}
              />
            </FormField>

            <FormField label={renderFieldLabel('socketMode', '启用 Socket Mode')}>
              <Segmented
                aria-label={renderFieldLabel('socketMode', '启用 Socket Mode')}
                value={isSocketMode ? 'socket' : 'http'}
                onValueChange={(next) =>
                  setFieldValue('socketMode', next === 'http' ? 'false' : 'true')
                }
                options={[
                  { value: 'socket', label: t('Socket Mode') },
                  { value: 'http', label: t('Events API') },
                ]}
              />
            </FormField>
          </Grid>

          <Grid min="16rem">
            <FormField
              label={renderFieldLabel('token', 'Bot User OAuth Token')}
              required={!isEdit}
              hint={
                isEdit
                  ? t('留空保留原令牌；修改需通过 auth.test 核验同一 Workspace 与 Bot，支持 ${ENV_VAR}')
                  : fieldText(fieldMap.get('token'), locale, 'description')
              }
              htmlFor={`${baseId}-token`}
            >
              <Input
                id={`${baseId}-token`}
                type="password"
                autoComplete="off"
                value={values.token ?? ''}
                placeholder={isEdit ? '••••••' : 'xoxb-...'}
                onChange={(e) => setFieldValue('token', e.target.value)}
              />
            </FormField>

            {isSocketMode ? (
              <FormField
                label={renderFieldLabel('appToken', 'App-Level Token (Socket Mode)')}
                required={!isEdit || identityChanged || !mode.account.appTokenDisplay}
                hint={
                  isEdit
                    ? t('留空保留原 App Token；修改将触发替换账号，支持填写 ${ENV_VAR}')
                    : fieldText(fieldMap.get('appToken'), locale, 'description')
                }
                htmlFor={`${baseId}-appToken`}
              >
                <Input
                  id={`${baseId}-appToken`}
                  type="password"
                  autoComplete="off"
                  value={values.appToken ?? ''}
                  placeholder={isEdit ? '••••••' : 'xapp-...'}
                  disabled={isEdit && !status.runtime?.canReplace}
                  onChange={(e) => setFieldValue('appToken', e.target.value)}
                />
              </FormField>
            ) : (
              <FormField
                label={renderFieldLabel('signingSecret', 'Signing Secret (签名密钥)')}
                required={!isEdit || identityChanged || !mode.account.signingSecretDisplay}
                hint={
                  isEdit
                    ? t('留空保留原 Signing Secret；修改将触发替换账号，支持填写 ${ENV_VAR}')
                    : fieldText(fieldMap.get('signingSecret'), locale, 'description')
                }
                htmlFor={`${baseId}-signingSecret`}
              >
                <Input
                  id={`${baseId}-signingSecret`}
                  type="password"
                  autoComplete="off"
                  value={values.signingSecret ?? ''}
                  placeholder={isEdit ? '••••••' : 'Slack signing secret'}
                  disabled={isEdit && !status.runtime?.canReplace}
                  onChange={(e) => setFieldValue('signingSecret', e.target.value)}
                />
              </FormField>
            )}
          </Grid>

          <Grid min="16rem">
            <FormField
              label={renderFieldLabel('logLevel', 'SDK 日志级别')}
              hint={fieldText(fieldMap.get('logLevel'), locale, 'description')}
              htmlFor={`${baseId}-logLevel`}
            >
              <SelectField
                id={`${baseId}-logLevel`}
                value={normalizeLogLevel(values.logLevel)}
                onValueChange={(next) => setFieldValue('logLevel', next)}
                options={[
                  { value: 'error', label: t('错误 (error)') },
                  { value: 'warn', label: t('警告 (warn，默认)') },
                  { value: 'info', label: t('信息 (info)') },
                  { value: 'debug', label: t('调试 (debug)') },
                ]}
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
                onChange={(e) => setFieldValue('commandPrefix', e.target.value)}
              />
            </FormField>
          </Grid>

          {!isSocketMode ? (
            <div className="space-y-3 rounded-3 border p-3">
              <FormField
                label={renderFieldLabel('webhookPath', 'HTTP Events 本地路由')}
                hint={fieldText(fieldMap.get('webhookPath'), locale, 'description')}
                htmlFor={`${baseId}-webhookPath`}
              >
                <Input
                  id={`${baseId}-webhookPath`}
                  value={values.webhookPath ?? ''}
                  placeholder={DEFAULT_WEBHOOK_PATH}
                  onChange={(e) => setFieldValue('webhookPath', e.target.value)}
                />
              </FormField>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2 border p-2 bg-sunken">
                <CodeText className="min-w-0 flex-1 break-all">{dialogWebhookPreview}</CodeText>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleCopyWebhook()}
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
            <div className="flex items-center justify-between gap-4 rounded-3 border p-3">
              <label htmlFor={`${baseId}-autostart`} className="text-body font-medium cursor-pointer">
                {t('保存后立即启动连接')}
              </label>
              <Switch
                id={`${baseId}-autostart`}
                checked={autoStart}
                onCheckedChange={setAutoStart}
              />
            </div>
          ) : null}

          <Disclosure summary={t('流式输出、心跳与本地代理（高级）')}>
            <div className="space-y-4 pt-2">
              <Grid min="14rem">
                <FormField
                  label={t('流式回复 (streaming)')}
                  hint={fieldText(fieldMap.get('streaming'), locale, 'description')}
                  htmlFor={`${baseId}-streaming`}
                >
                  <SelectField
                    id={`${baseId}-streaming`}
                    value={values.streaming ?? ''}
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
                    placeholder="1000"
                    onChange={(e) => setFieldValue('streamingIntervalMs', e.target.value)}
                  />
                </FormField>

                <FormField
                  label={t('心跳超时时间 (ms)')}
                  hint={fieldText(fieldMap.get('clientPingTimeout'), locale, 'description')}
                  htmlFor={`${baseId}-clientPingTimeout`}
                >
                  <Input
                    id={`${baseId}-clientPingTimeout`}
                    type="number"
                    value={values.clientPingTimeout ?? ''}
                    placeholder="15000"
                    onChange={(e) => setFieldValue('clientPingTimeout', e.target.value)}
                  />
                </FormField>

                {isSocketMode ? (
                  <FormField
                    label={renderFieldLabel('webhookPath', 'HTTP Events 本地路由')}
                    hint={fieldText(fieldMap.get('webhookPath'), locale, 'description')}
                    htmlFor={`${baseId}-webhookPath-adv`}
                  >
                    <Input
                      id={`${baseId}-webhookPath-adv`}
                      value={values.webhookPath ?? ''}
                      placeholder={DEFAULT_WEBHOOK_PATH}
                      onChange={(e) => setFieldValue('webhookPath', e.target.value)}
                    />
                  </FormField>
                ) : (
                  <FormField
                    label={renderFieldLabel('appToken', 'App-Level Token (Socket Mode)')}
                    hint={fieldText(fieldMap.get('appToken'), locale, 'description')}
                    htmlFor={`${baseId}-appToken-adv`}
                  >
                    <Input
                      id={`${baseId}-appToken-adv`}
                      type="password"
                      autoComplete="off"
                      value={values.appToken ?? ''}
                      placeholder={isEdit ? '••••••' : 'xapp-...'}
                      disabled={isEdit && !status.runtime?.canReplace}
                      onChange={(e) => setFieldValue('appToken', e.target.value)}
                    />
                  </FormField>
                )}

                {isSocketMode ? (
                  <FormField
                    label={renderFieldLabel('signingSecret', 'Signing Secret (签名密钥)')}
                    hint={fieldText(fieldMap.get('signingSecret'), locale, 'description')}
                    htmlFor={`${baseId}-signingSecret-adv`}
                  >
                    <Input
                      id={`${baseId}-signingSecret-adv`}
                      type="password"
                      autoComplete="off"
                      value={values.signingSecret ?? ''}
                      placeholder={isEdit ? '••••••' : 'Slack signing secret'}
                      disabled={isEdit && !status.runtime?.canReplace}
                      onChange={(e) => setFieldValue('signingSecret', e.target.value)}
                    />
                  </FormField>
                ) : null}

                <FormField
                  label={renderFieldLabel('webApiProxy.port', 'Web API 代理端口')}
                  hint={fieldText(fieldMap.get('webApiProxy.port'), locale, 'description')}
                  htmlFor={`${baseId}-webApiProxyPort`}
                >
                  <Input
                    id={`${baseId}-webApiProxyPort`}
                    type="number"
                    value={values['webApiProxy.port'] ?? ''}
                    placeholder="7890"
                    onChange={(e) => setFieldValue('webApiProxy.port', e.target.value)}
                  />
                </FormField>

                <FormField
                  label={renderFieldLabel('streamProxy.port', 'Socket Mode 代理端口')}
                  hint={fieldText(fieldMap.get('streamProxy.port'), locale, 'description')}
                  htmlFor={`${baseId}-streamProxyPort`}
                >
                  <Input
                    id={`${baseId}-streamProxyPort`}
                    type="number"
                    value={values['streamProxy.port'] ?? ''}
                    placeholder="7890"
                    onChange={(e) => setFieldValue('streamProxy.port', e.target.value)}
                  />
                </FormField>

                <FormField
                  label={renderFieldLabel('streamProxy.serverName', 'Socket Mode TLS 主机名')}
                  hint={fieldText(fieldMap.get('streamProxy.serverName'), locale, 'description')}
                  htmlFor={`${baseId}-streamProxyServerName`}
                >
                  <Input
                    id={`${baseId}-streamProxyServerName`}
                    value={values['streamProxy.serverName'] ?? ''}
                    placeholder="wss-primary.slack.com"
                    onChange={(e) => setFieldValue('streamProxy.serverName', e.target.value)}
                  />
                </FormField>
              </Grid>
            </div>
          </Disclosure>

          <DialogFooter>
            <Button type="button" variant="secondary" disabled={submitting} onClick={onClose}>
              {t('取消')}
            </Button>
            <Button type="submit" variant="primary" disabled={submitting}>
              {identityChanged
                ? t('确认替换并保存')
                : isEdit
                  ? t('保存更改')
                  : autoStart
                    ? t('保存并启动')
                    : t('创建账号')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface DeleteAccountDialogProps {
  readonly target: SlackAccountView | null;
  readonly onClose: () => void;
  readonly onConfirm: (account: SlackAccountView) => Promise<void>;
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
      description={target ? t('确定删除 Slack 应用「{0}」？运行时会停止该实例并从配置清单移除。', target.id) : ''}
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
          <div className="space-y-4">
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
          </div>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="primary" onClick={onClose}>
            {t('关闭')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
