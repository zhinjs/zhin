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
  StatusDot,
  Switch,
} from '@zhin.js/console-ui';
import {
  DEFAULT_API_BASE_URL,
  DEFAULT_WEBHOOK_PATH,
  buildWebhookUrl,
  defaultPreviewOrigin,
  errorText,
  fieldText,
  type ConnectionTestResult,
  type DingtalkAccountView,
} from './workbench.js';

export type AccountEditorMode =
  | { readonly open: false }
  | { readonly open: true; readonly kind: 'add' }
  | { readonly open: true; readonly kind: 'edit'; readonly account: DingtalkAccountView };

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
  'appSecret',
  'mode',
  'webhookPath',
  'apiBaseUrl',
  'cardTemplateId',
  'cardButtonCount',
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
      setValues({ mode: 'stream' });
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
      if (!prefill.mode) {
        prefill.mode = mode.account.mode;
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

  const identityChanged = useMemo(() => {
    if (!isEdit) return false;
    if (trimmedId !== '' && trimmedId !== originalId) return true;
    const appKeyVal = (values.appKey ?? '').trim();
    const initAppKey = initialValues.appKey ?? '';
    if (appKeyVal !== '' && appKeyVal !== initAppKey) return true;
    const robotVal = (values.robotCode ?? '').trim();
    const initRobot = initialValues.robotCode ?? '';
    if (robotVal !== '' && robotVal !== initRobot) return true;
    if (initRobot !== '' && robotVal === '') return true;
    return false;
  }, [initialValues.appKey, initialValues.robotCode, isEdit, originalId, trimmedId, values.appKey, values.robotCode]);

  const currentMode: 'stream' | 'webhook' = values.mode === 'stream' ? 'stream' : 'webhook';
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

    const appKeyTrimmed = (values.appKey ?? '').trim();
    const appSecretTrimmed = (values.appSecret ?? '').trim();
    if (targetKind === 'add' || targetKind === 'replace') {
      if (!appKeyTrimmed || appKeyTrimmed === '••••••') {
        setFormError(t('AppKey (Client ID) 不能为空'));
        return;
      }
      if (!appSecretTrimmed || appSecretTrimmed === '••••••') {
        setFormError(t('AppSecret (Client Secret) 不能为空'));
        return;
      }
    }

    const apiBaseUrlTrimmed = (values.apiBaseUrl ?? '').trim();
    if (apiBaseUrlTrimmed && !/^https?:\/\//iu.test(apiBaseUrlTrimmed)) {
      setFormError(t('API 接口地址需以 http:// 或 https:// 开头'));
      return;
    }

    const btnCountRaw = (values.cardButtonCount ?? '').trim();
    if (btnCountRaw) {
      const btnCount = Number(btnCountRaw);
      if (!Number.isInteger(btnCount) || btnCount < 1 || btnCount > 5) {
        setFormError(t('卡片按钮槽位数必须是 1–5 之间的整数'));
        return;
      }
    }

    const submitValues: Record<string, string> = {};
    const keysToProcess = targetKind === 'update' ? [...MUTABLE_FIELDS] : [
      'appKey',
      'appSecret',
      'robotCode',
      'mode',
      'webhookPath',
      'apiBaseUrl',
      'cardTemplateId',
      'cardButtonCount',
      'commandPrefix',
    ];

    for (const key of keysToProcess) {
      const field = fieldMap.get(key);
      const rawVal = values[key] ?? '';
      const isPrefix = key === 'commandPrefix';
      const cleaned = isPrefix ? (rawVal.trim() === '' ? '' : rawVal) : rawVal.trim();

      if (key === 'cardButtonCount') {
        if (cleaned) submitValues[key] = cleaned;
        continue;
      }

      if (field?.secret || field?.env || key === 'appSecret' || key === 'appKey' || key === 'robotCode') {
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
            {isEdit ? t('编辑钉钉机器人') : t('新增钉钉机器人')}
          </DialogTitle>
          <DialogDescription>
            {t('Stream 长连接（推荐，免公网）')} / {t('HTTP Webhook 回调')}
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
                {t('检测到修改了账号身份字段（账号 ID / AppKey / RobotCode）：保存将执行「替换账号」，请同时填写完整的 AppKey 与 AppSecret，新实例不会继承旧会话状态')}
              </AlertDescription>
            </Alert>
          ) : null}

          <Grid min="16rem">
            <FormField label={t('账号 ID')} required htmlFor={`${baseId}-id`}>
              <Input
                id={`${baseId}-id`}
                value={accountId}
                placeholder="dingtalk-main"
                disabled={isEdit && !status.runtime?.canReplace}
                onChange={(e) => setAccountId(e.target.value)}
              />
            </FormField>

            <FormField label={renderFieldLabel('mode', '连接模式')}>
              <Segmented
                aria-label={renderFieldLabel('mode', '连接模式')}
                value={currentMode}
                onValueChange={(next) => setFieldValue('mode', next === 'webhook' ? 'webhook' : 'stream')}
                options={[
                  { value: 'stream', label: t('Stream 模式') },
                  { value: 'webhook', label: t('Webhook 模式') },
                ]}
              />
            </FormField>
          </Grid>

          <Grid min="16rem">
            <FormField
              label={renderFieldLabel('appKey', 'AppKey / Client ID')}
              required={!isEdit}
              hint={
                isEdit
                  ? t('留空保持原身份标识；修改将触发替换账号，支持填写 ${ENV_VAR}')
                  : fieldText(fieldMap.get('appKey'), locale, 'description')
              }
              htmlFor={`${baseId}-appKey`}
            >
              <Input
                id={`${baseId}-appKey`}
                value={values.appKey ?? ''}
                placeholder={isEdit ? '••••••' : 'dingxxxxxxxxxxxx'}
                disabled={isEdit && !status.runtime?.canReplace}
                onChange={(e) => setFieldValue('appKey', e.target.value)}
              />
            </FormField>

            <FormField
              label={renderFieldLabel('appSecret', 'AppSecret / Client Secret')}
              required={!isEdit}
              hint={
                isEdit
                  ? t('留空保留原密钥；支持填写 ${ENV_VAR} 引用环境变量')
                  : fieldText(fieldMap.get('appSecret'), locale, 'description')
              }
              htmlFor={`${baseId}-appSecret`}
            >
              <Input
                id={`${baseId}-appSecret`}
                type="password"
                value={values.appSecret ?? ''}
                placeholder={isEdit ? '••••••' : 'AppSecret'}
                onChange={(e) => setFieldValue('appSecret', e.target.value)}
              />
            </FormField>
          </Grid>

          <Grid min="16rem">
            <FormField
              label={renderFieldLabel('robotCode', 'RobotCode (机器人编码)')}
              hint={
                isEdit
                  ? t('留空保持原身份标识；修改将触发替换账号，支持填写 ${ENV_VAR}')
                  : fieldText(fieldMap.get('robotCode'), locale, 'description')
              }
              htmlFor={`${baseId}-robotCode`}
            >
              <Input
                id={`${baseId}-robotCode`}
                value={values.robotCode ?? ''}
                placeholder={isEdit ? '••••••' : 'dingxxxxxxxxxxxx'}
                disabled={isEdit && !status.runtime?.canReplace}
                onChange={(e) => setFieldValue('robotCode', e.target.value)}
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

          {currentMode === 'webhook' ? (
            <div className="space-y-3 rounded-3 border p-3">
              <FormField
                label={renderFieldLabel('webhookPath', 'Webhook 回调路径')}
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

          <Disclosure summary={t('高级连接与互动卡片配置')}>
            <div className="space-y-4 pt-2">
              <Grid min="14rem">
                <FormField
                  label={renderFieldLabel('apiBaseUrl', 'API 接口地址')}
                  hint={fieldText(fieldMap.get('apiBaseUrl'), locale, 'description')}
                  htmlFor={`${baseId}-apiBaseUrl`}
                >
                  <Input
                    id={`${baseId}-apiBaseUrl`}
                    value={values.apiBaseUrl ?? ''}
                    placeholder={DEFAULT_API_BASE_URL}
                    onChange={(e) => setFieldValue('apiBaseUrl', e.target.value)}
                  />
                </FormField>

                {currentMode === 'webhook' ? null : (
                  <FormField
                    label={renderFieldLabel('webhookPath', 'Webhook 回调路径')}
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
                )}

                <FormField
                  label={renderFieldLabel('cardTemplateId', '互动卡片模板 ID')}
                  hint={fieldText(fieldMap.get('cardTemplateId'), locale, 'description')}
                  htmlFor={`${baseId}-cardTemplateId`}
                >
                  <Input
                    id={`${baseId}-cardTemplateId`}
                    value={values.cardTemplateId ?? ''}
                    placeholder="xxxxxxxx.schema"
                    onChange={(e) => setFieldValue('cardTemplateId', e.target.value)}
                  />
                </FormField>

                <FormField
                  label={renderFieldLabel('cardButtonCount', '卡片按钮槽位数（1–5）')}
                  hint={fieldText(fieldMap.get('cardButtonCount'), locale, 'description')}
                  htmlFor={`${baseId}-cardButtonCount`}
                >
                  <Input
                    id={`${baseId}-cardButtonCount`}
                    type="number"
                    value={values.cardButtonCount ?? ''}
                    placeholder="2"
                    onChange={(e) => setFieldValue('cardButtonCount', e.target.value)}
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
  readonly target: DingtalkAccountView | null;
  readonly onClose: () => void;
  readonly onConfirm: (account: DingtalkAccountView) => Promise<void>;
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
      description={target ? t('确定删除钉钉机器人「{0}」？运行时会停止该实例并从配置清单移除。', target.id) : ''}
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
