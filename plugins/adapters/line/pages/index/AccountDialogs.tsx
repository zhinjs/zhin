import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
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
  StatusDot,
  Switch,
} from '@zhin.js/console-ui';
import {
  DEFAULT_API_BASE_URL,
  DEFAULT_WEBHOOK_PATH,
  MigrationDeferredError,
  buildWebhookUrl,
  defaultPreviewOrigin,
  errorText,
  fieldText,
  type ConnectionTestResult,
  type LineAccountView,
} from './workbench.js';

export type AccountEditorMode =
  | { readonly open: false }
  | { readonly open: true; readonly kind: 'add' }
  | { readonly open: true; readonly kind: 'edit'; readonly account: LineAccountView };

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
  'channelSecret',
  'channelAccessToken',
  'webhookPath',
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
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
  }, []);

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
      setValues({ webhookPath: DEFAULT_WEBHOOK_PATH });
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
      if (!Object.hasOwn(prefill, 'webhookPath')) {
        prefill.webhookPath = mode.account.webhookPath || DEFAULT_WEBHOOK_PATH;
      }
      if (!Object.hasOwn(prefill, 'apiBaseUrl') && Object.hasOwn(src, 'apiBaseUrl')) {
        prefill.apiBaseUrl = src.apiBaseUrl ?? '';
      }
      if (!Object.hasOwn(prefill, 'commandPrefix') && Object.hasOwn(src, 'commandPrefix')) {
        prefill.commandPrefix = src.commandPrefix ?? '';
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
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => setCopiedUrl(false), 2000);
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

    const secretTrimmed = (values.channelSecret ?? '').trim();
    const tokenTrimmed = (values.channelAccessToken ?? '').trim();
    if (targetKind === 'add' || targetKind === 'replace') {
      if (!secretTrimmed || secretTrimmed === '••••••') {
        setFormError(t('Channel Secret 不能为空'));
        return;
      }
      if (!tokenTrimmed || tokenTrimmed === '••••••') {
        setFormError(t('Channel Access Token 不能为空'));
        return;
      }
    }

    const apiBaseUrlTrimmed = (values.apiBaseUrl ?? '').trim();
    if (apiBaseUrlTrimmed && !/^https?:\/\//iu.test(apiBaseUrlTrimmed)) {
      setFormError(t('API Base URL 必须以 http:// 或 https:// 开头'));
      return;
    }

    const submitValues: Record<string, string> = {};
    const keysToProcess = targetKind === 'update'
      ? [...MUTABLE_FIELDS]
      : ['channelSecret', 'channelAccessToken', 'webhookPath', 'apiBaseUrl', 'commandPrefix'];

    for (const key of keysToProcess) {
      const field = fieldMap.get(key);
      const rawVal = values[key] ?? '';
      const isPrefix = key === 'commandPrefix';
      const cleaned = isPrefix ? (rawVal.trim() === '' ? '' : rawVal) : rawVal.trim();

      if (
        field?.secret ||
        field?.env ||
        key === 'channelSecret' ||
        key === 'channelAccessToken'
      ) {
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
      if (error instanceof MigrationDeferredError) {
        onClose();
        return;
      }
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
            {isEdit ? t('编辑 LINE 账号') : t('新增 LINE 账号')}
          </DialogTitle>
          <DialogDescription>
            {t('配置 LINE Messaging API 频道密钥、长效访问令牌与 Webhook 回调路径')}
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
                {t('检测到修改了账号 ID：保存将执行「替换账号」，请重新填写完整的 Channel Secret 与 Channel Access Token，新实例不会继承旧会话状态')}
              </AlertDescription>
            </Alert>
          ) : null}

          <Grid min="16rem">
            <FormField label={t('账号 ID')} required htmlFor={`${baseId}-id`}>
              <Input
                id={`${baseId}-id`}
                value={accountId}
                placeholder="line-main"
                disabled={isEdit && !status.runtime?.canReplace}
                onChange={(e) => setAccountId(e.target.value)}
              />
            </FormField>

            <FormField
              label={renderFieldLabel('webhookPath', 'Webhook 路径')}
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
          </Grid>

          <FormField
            label={renderFieldLabel('channelSecret', 'Channel Secret')}
            required={!isEdit}
            hint={
              isEdit
                ? t('留空保留原频道密钥；支持填写 ${ENV_VAR} 引用环境变量')
                : fieldText(fieldMap.get('channelSecret'), locale, 'description')
            }
            htmlFor={`${baseId}-channelSecret`}
          >
            <Input
              id={`${baseId}-channelSecret`}
              type="password"
              autoComplete="off"
              value={values.channelSecret ?? ''}
              placeholder={isEdit ? '••••••' : '32 位 Channel Secret'}
              onChange={(e) => setFieldValue('channelSecret', e.target.value)}
            />
          </FormField>

          <FormField
            label={renderFieldLabel('channelAccessToken', 'Channel Access Token')}
            required={!isEdit}
            hint={
              isEdit
                ? t('留空保留原访问令牌；变更后会校验 /v2/bot/info 身份，支持 ${ENV_VAR}')
                : fieldText(fieldMap.get('channelAccessToken'), locale, 'description')
            }
            htmlFor={`${baseId}-channelAccessToken`}
          >
            <Input
              id={`${baseId}-channelAccessToken`}
              type="password"
              autoComplete="off"
              value={values.channelAccessToken ?? ''}
              placeholder={isEdit ? '••••••' : 'Channel Access Token'}
              onChange={(e) => setFieldValue('channelAccessToken', e.target.value)}
            />
          </FormField>

          <FormField
            label={t('命令前缀')}
            hint={t('可选：配置命令前缀（如 /、#），留空继承全局默认；编辑时清空可设为无前缀')}
            htmlFor={`${baseId}-commandPrefix`}
          >
            <Input
              id={`${baseId}-commandPrefix`}
              value={values.commandPrefix ?? ''}
              placeholder="/ "
              onChange={(e) => setFieldValue('commandPrefix', e.target.value)}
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

          <Disclosure summary={t('高级 API 连接与代理设置')}>
            <FormField
              label={renderFieldLabel('apiBaseUrl', 'API Base URL')}
              hint={t('默认 https://api.line.me；仅调试或私有代理场景需要修改')}
              htmlFor={`${baseId}-apiBaseUrl`}
            >
              <Input
                id={`${baseId}-apiBaseUrl`}
                value={values.apiBaseUrl ?? ''}
                placeholder={DEFAULT_API_BASE_URL}
                onChange={(e) => setFieldValue('apiBaseUrl', e.target.value)}
              />
            </FormField>
          </Disclosure>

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

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
              {t('取消')}
            </Button>
            <Button type="submit" variant="primary" loading={submitting}>
              {isEdit
                ? identityChanged
                  ? t('确认替换并保存')
                  : t('保存更改')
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
  readonly target: LineAccountView | null;
  readonly onClose: () => void;
  readonly onConfirm: (account: LineAccountView) => Promise<void>;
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
      description={target ? t('确定删除 LINE 账号「{0}」？运行时会停止该实例并从配置清单移除。', target.id) : ''}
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
                  ? (locale === 'en' ? 'Reachable' : '接口可达')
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
