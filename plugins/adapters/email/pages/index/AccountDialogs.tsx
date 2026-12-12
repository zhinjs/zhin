import React, { useEffect, useId, useMemo, useState } from 'react';
import { AlertCircle, CopyCheck } from 'lucide-react';
import type { AdapterConsoleFieldView, AdapterConsoleStatus, PluginUiText } from '@zhin.js/client';
import {
  Alert,
  AlertDescription,
  Button,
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
  SelectField,
  StatusDot,
  Switch,
} from '@zhin.js/console-ui';
import {
  DEFAULT_CHECK_INTERVAL_MS,
  DEFAULT_DOWNLOAD_PATH,
  DEFAULT_MAILBOX,
  DEFAULT_MAX_FILE_SIZE_BYTES,
  DEFAULT_RECONNECT_INTERVAL_MS,
  EMAIL_LOG_LEVEL_VALUES,
  EMAIL_PROVIDER_PRESETS,
  MigrationDeferredError,
  detectEmailPreset,
  errorText,
  fieldText,
  logLevelLabel,
  type ConnectionTestResult,
  type EmailAccountView,
  type EmailProviderPreset,
} from './workbench.js';

export type AccountEditorMode =
  | { readonly open: false }
  | { readonly open: true; readonly kind: 'add'; readonly initialPreset?: EmailProviderPreset }
  | { readonly open: true; readonly kind: 'edit'; readonly account: EmailAccountView };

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

const EMAIL_IDENTITY_FIELDS = [
  'id',
  'smtp.host',
  'smtp.auth.user',
  'imap.host',
  'imap.user',
] as const;

const EMAIL_MUTABLE_FIELDS = [
  'smtp.port',
  'smtp.secure',
  'smtp.serverName',
  'smtp.auth.pass',
  'imap.port',
  'imap.tls',
  'imap.serverName',
  'imap.password',
  'imap.mailbox',
  'imap.checkInterval',
  'imap.reconnectInterval',
  'imap.markSeen',
  'attachments.enabled',
  'attachments.downloadPath',
  'attachments.maxFileSize',
  'logLevel',
  'commandPrefix',
] as const;

const EMAIL_ALL_CONFIG_FIELDS = [
  'smtp.host',
  'smtp.port',
  'smtp.secure',
  'smtp.serverName',
  'smtp.auth.user',
  'smtp.auth.pass',
  'imap.host',
  'imap.port',
  'imap.tls',
  'imap.serverName',
  'imap.user',
  'imap.password',
  'imap.mailbox',
  'imap.checkInterval',
  'imap.reconnectInterval',
  'imap.markSeen',
  'attachments.enabled',
  'attachments.downloadPath',
  'attachments.maxFileSize',
  'logLevel',
  'commandPrefix',
] as const;

const SECRET_KEYS = new Set(['smtp.auth.pass', 'imap.password']);
const BOOLEAN_KEYS = new Set(['smtp.secure', 'imap.tls', 'imap.markSeen', 'attachments.enabled']);
const POSITIVE_INT_KEYS = new Set([
  'imap.checkInterval',
  'imap.reconnectInterval',
  'attachments.maxFileSize',
]);
const TLS_SERVER_NAME_KEYS = new Set(['smtp.serverName', 'imap.serverName']);

function isEnvReference(value: string | undefined): boolean {
  if (!value) return false;
  return /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/u.test(value.trim());
}

function isValidPort(raw: string): boolean {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 65535;
}

function presetValuesRecord(preset: EmailProviderPreset): Record<string, string> {
  return {
    'smtp.host': preset.smtpHost,
    'smtp.port': String(preset.smtpPort),
    'smtp.secure': String(preset.smtpSecure),
    'imap.host': preset.imapHost,
    'imap.port': String(preset.imapPort),
    'imap.tls': String(preset.imapTls),
  };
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
  const [selectedPresetId, setSelectedPresetId] = useState<EmailProviderPreset['id'] | ''>('');
  const [autoStart, setAutoStart] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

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
      return;
    }
    setFormError(null);
    setSubmitting(false);
    setTouchedCommandPrefix(false);

    if (mode.kind === 'add') {
      const preset = mode.initialPreset ?? EMAIL_PROVIDER_PRESETS.find((p) => p.id === 'qq')!;
      setAccountId('');
      setSelectedPresetId(preset.id);
      setValues({
        ...presetValuesRecord(preset),
        'imap.mailbox': DEFAULT_MAILBOX,
        'imap.markSeen': 'true',
        'attachments.enabled': 'false',
        'attachments.downloadPath': DEFAULT_DOWNLOAD_PATH,
        logLevel: 'off',
      });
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
      if (!Object.hasOwn(prefill, 'smtp.host')) prefill['smtp.host'] = mode.account.smtpHost;
      if (!Object.hasOwn(prefill, 'smtp.port')) prefill['smtp.port'] = mode.account.smtpPort;
      if (!Object.hasOwn(prefill, 'smtp.secure')) prefill['smtp.secure'] = String(mode.account.smtpSecure);
      if (!Object.hasOwn(prefill, 'smtp.auth.user')) prefill['smtp.auth.user'] = mode.account.smtpUser;
      if (!Object.hasOwn(prefill, 'imap.host')) prefill['imap.host'] = mode.account.imapHost;
      if (!Object.hasOwn(prefill, 'imap.port')) prefill['imap.port'] = mode.account.imapPort;
      if (!Object.hasOwn(prefill, 'imap.tls')) prefill['imap.tls'] = String(mode.account.imapTls);
      if (!Object.hasOwn(prefill, 'imap.user')) prefill['imap.user'] = mode.account.imapUser;
      if (!Object.hasOwn(prefill, 'imap.mailbox')) prefill['imap.mailbox'] = mode.account.imapMailbox;
      if (!Object.hasOwn(prefill, 'imap.markSeen')) prefill['imap.markSeen'] = String(mode.account.imapMarkSeen);
      if (!Object.hasOwn(prefill, 'attachments.enabled')) {
        prefill['attachments.enabled'] = String(mode.account.attachmentsEnabled);
      }
      if (!Object.hasOwn(prefill, 'logLevel')) prefill.logLevel = mode.account.logLevel;

      const matched = detectEmailPreset(prefill['smtp.host'] ?? '', prefill['imap.host'] ?? '');
      setSelectedPresetId(matched?.id ?? '');
      setAccountId(mode.account.id);
      setValues(prefill);
      setInitialValues(prefill);
      setAutoStart(false);
    }
  }, [mode, status.fields]);

  const isEdit = mode.open && mode.kind === 'edit';
  const originalAccount = isEdit ? mode.account : undefined;
  const trimmedId = accountId.trim();
  const canReplace = Boolean(status.runtime?.canReplace);
  const identityFieldSet = new Set(status.runtime?.identityFields ?? EMAIL_IDENTITY_FIELDS);

  const identityChanged = isEdit && originalAccount !== undefined && (
    (trimmedId !== '' && trimmedId !== originalAccount.id) ||
    (values['smtp.host'] ?? '').trim() !== originalAccount.smtpHost ||
    (values['smtp.auth.user'] ?? '').trim() !== originalAccount.smtpUser ||
    (values['imap.host'] ?? '').trim() !== originalAccount.imapHost ||
    (values['imap.user'] ?? '').trim() !== originalAccount.imapUser
  );

  const activePreset =
    EMAIL_PROVIDER_PRESETS.find((preset) => preset.id === selectedPresetId) ??
    detectEmailPreset(values['smtp.host'] ?? '', values['imap.host'] ?? '');

  const setFieldValue = (key: string, next: string) => {
    if (key === 'commandPrefix') setTouchedCommandPrefix(true);
    setValues((prev) => ({ ...prev, [key]: next }));
  };

  const applyPreset = (preset: EmailProviderPreset) => {
    setSelectedPresetId(preset.id);
    setValues((prev) => ({
      ...prev,
      ...presetValuesRecord(preset),
    }));
  };

  const handleSyncSmtpToImap = () => {
    setValues((prev) => ({
      ...prev,
      ...(prev['smtp.auth.user'] ? { 'imap.user': prev['smtp.auth.user'] } : {}),
      ...(prev['smtp.auth.pass'] ? { 'imap.password': prev['smtp.auth.pass'] } : {}),
    }));
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mode.open || submitting) return;
    setFormError(null);

    if (!trimmedId) {
      setFormError(t('账号 ID 不能为空'));
      return;
    }

    const smtpHost = (values['smtp.host'] ?? '').trim();
    const smtpUser = (values['smtp.auth.user'] ?? '').trim();
    const imapHost = (values['imap.host'] ?? '').trim();
    const imapUser = (values['imap.user'] ?? '').trim();
    if (!smtpHost || !smtpUser) {
      setFormError(t('SMTP 主机与发件邮箱账号不能为空'));
      return;
    }
    if (!imapHost || !imapUser) {
      setFormError(t('IMAP 主机与收件邮箱账号不能为空'));
      return;
    }

    const smtpPort = (values['smtp.port'] ?? '').trim();
    const imapPort = (values['imap.port'] ?? '').trim();
    if (!isValidPort(smtpPort) || !isValidPort(imapPort)) {
      setFormError(t('SMTP 端口与 IMAP 端口必须是 1-65535 之间的整数'));
      return;
    }

    const targetKind: AccountEditorSubmitPayload['kind'] = !isEdit
      ? 'add'
      : identityChanged
        ? 'replace'
        : 'update';

    const smtpPass = (values['smtp.auth.pass'] ?? '').trim();
    const imapPass = (values['imap.password'] ?? '').trim();
    if (targetKind === 'add' || targetKind === 'replace') {
      if (!smtpPass || smtpPass === '••••••') {
        setFormError(t('SMTP 授权码 / 密码不能为空'));
        return;
      }
      if (!imapPass || imapPass === '••••••') {
        setFormError(t('IMAP 授权码 / 密码不能为空'));
        return;
      }
    }

    for (const sniKey of TLS_SERVER_NAME_KEYS) {
      const sni = (values[sniKey] ?? '').trim();
      if (sni && /[\s/:@?#]/u.test(sni)) {
        setFormError(t('TLS SNI 主机名不能包含空格或 URL 协议字符'));
        return;
      }
      if (targetKind === 'update' && !sni && initialValues[sniKey]) {
        setFormError(t('已配置的 TLS SNI 主机名不可直接置空；如需移除请通过编辑身份重新创建账号'));
        return;
      }
    }

    for (const numKey of POSITIVE_INT_KEYS) {
      const raw = (values[numKey] ?? '').trim();
      if (raw) {
        const num = Number(raw);
        if (!Number.isInteger(num) || num <= 0) {
          setFormError(t('轮询间隔、重连间隔与附件大小上限必须为正整数'));
          return;
        }
      }
    }

    const submitValues: Record<string, string> = {};
    const keysToProcess = targetKind === 'update' ? EMAIL_MUTABLE_FIELDS : EMAIL_ALL_CONFIG_FIELDS;

    for (const key of keysToProcess) {
      const field = fieldMap.get(key);
      const rawVal = values[key] ?? '';
      const isPrefix = key === 'commandPrefix';
      const cleaned = isPrefix ? (rawVal.trim() === '' ? '' : rawVal) : rawVal.trim();

      if (field?.secret || field?.env || SECRET_KEYS.has(key)) {
        if (cleaned && cleaned !== '••••••') {
          submitValues[key] = cleaned;
        }
        continue;
      }

      if (BOOLEAN_KEYS.has(key)) {
        if (cleaned === 'true' || cleaned === 'false') {
          submitValues[key] = cleaned;
        }
        continue;
      }

      if (POSITIVE_INT_KEYS.has(key) || TLS_SERVER_NAME_KEYS.has(key)) {
        if (cleaned) {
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
          initialValues[key] !== '' &&
          key !== 'imap.mailbox' &&
          key !== 'attachments.downloadPath'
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

  const lockIdentityField = (key: string) =>
    isEdit && !canReplace && identityFieldSet.has(key);

  const logLevelOptions = EMAIL_LOG_LEVEL_VALUES.map((level) => ({
    value: level,
    label: logLevelLabel(level, i18n),
  }));

  return (
    <Dialog open={mode.open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <DialogContent className="overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {isEdit ? t('编辑邮箱账号') : t('新增邮箱账号')}
          </DialogTitle>
          <DialogDescription>
            {t('一键应用常见邮箱服务商参数，并配置 SMTP 发信、IMAP 收信与协议日志级别')}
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
                {t('检测到修改了身份字段（账号 ID / SMTP 主机或账号 / IMAP 主机或账号）：保存将执行「替换账号」，请填写完整的 SMTP 与 IMAP 授权码')}
              </AlertDescription>
            </Alert>
          ) : null}

          <div className="space-y-2 rounded-3 border p-3">
            <p className="text-body font-medium">{t('一键预设快捷填充')}</p>
            <div className="flex flex-wrap items-center gap-2">
              {EMAIL_PROVIDER_PRESETS.map((preset) => (
                <Button
                  key={preset.id}
                  type="button"
                  size="sm"
                  variant={selectedPresetId === preset.id ? 'primary' : 'outline'}
                  disabled={isEdit && !canReplace}
                  onClick={() => applyPreset(preset)}
                >
                  {locale === 'en' ? preset.labelEn : preset.label}
                </Button>
              ))}
            </div>
            {activePreset ? (
              <p className="text-label text-muted-foreground">
                {locale === 'en' ? activePreset.authNoteEn : activePreset.authNote}
              </p>
            ) : (
              <p className="text-label text-muted-foreground">
                {t('点击预设自动填充 SMTP / IMAP 主机、端口与 TLS 选项；若已配置自定义 TLS SNI 主机名也会提示')}
              </p>
            )}
          </div>

          <Grid min="16rem">
            <FormField label={t('账号 ID')} required htmlFor={`${baseId}-id`}>
              <Input
                id={`${baseId}-id`}
                value={accountId}
                placeholder="email-main"
                disabled={lockIdentityField('id')}
                onChange={(e) => setAccountId(e.target.value)}
              />
            </FormField>

            <FormField
              label={renderFieldLabel('logLevel', '协议日志级别')}
              htmlFor={`${baseId}-logLevel`}
            >
              <SelectField
                id={`${baseId}-logLevel`}
                value={values.logLevel || 'off'}
                options={logLevelOptions}
                onValueChange={(next) => setFieldValue('logLevel', next)}
              />
            </FormField>
          </Grid>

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

          <div className="space-y-3 rounded-3 border p-3">
            <p className="text-body font-medium">{t('SMTP 发信配置')}</p>
            <Grid min="14rem">
              <FormField label={renderFieldLabel('smtp.host', 'SMTP 发件服务器')} required htmlFor={`${baseId}-smtpHost`}>
                <Input
                  id={`${baseId}-smtpHost`}
                  value={values['smtp.host'] ?? ''}
                  placeholder="smtp.qq.com"
                  disabled={lockIdentityField('smtp.host')}
                  onChange={(e) => setFieldValue('smtp.host', e.target.value)}
                />
              </FormField>
              <FormField label={renderFieldLabel('smtp.port', 'SMTP 端口')} required htmlFor={`${baseId}-smtpPort`}>
                <Input
                  id={`${baseId}-smtpPort`}
                  value={values['smtp.port'] ?? ''}
                  placeholder="465"
                  onChange={(e) => setFieldValue('smtp.port', e.target.value)}
                />
              </FormField>
            </Grid>
            <Grid min="14rem">
              <FormField label={renderFieldLabel('smtp.auth.user', 'SMTP 发件邮箱账号')} required htmlFor={`${baseId}-smtpUser`}>
                <Input
                  id={`${baseId}-smtpUser`}
                  value={values['smtp.auth.user'] ?? ''}
                  placeholder="bot@example.com"
                  disabled={lockIdentityField('smtp.auth.user')}
                  onChange={(e) => setFieldValue('smtp.auth.user', e.target.value)}
                />
              </FormField>
              <FormField
                label={renderFieldLabel('smtp.auth.pass', 'SMTP 授权码 / 密码')}
                required={!isEdit || identityChanged}
                hint={isEdit ? t('留空保留原授权码；如使用环境变量请填 ${ENV_VAR}') : undefined}
                htmlFor={`${baseId}-smtpPass`}
              >
                <Input
                  id={`${baseId}-smtpPass`}
                  type="password"
                  autoComplete="off"
                  value={values['smtp.auth.pass'] ?? ''}
                  placeholder={isEdit ? '••••••' : '授权码 / App Password'}
                  onChange={(e) => setFieldValue('smtp.auth.pass', e.target.value)}
                />
              </FormField>
            </Grid>
            <div className="flex items-center justify-between gap-4">
              <label htmlFor={`${baseId}-smtpSecure`} className="text-body cursor-pointer">
                {renderFieldLabel('smtp.secure', '启用 SMTP SSL/TLS')}
              </label>
              <Switch
                id={`${baseId}-smtpSecure`}
                checked={values['smtp.secure'] !== 'false'}
                onCheckedChange={(checked) => setFieldValue('smtp.secure', String(checked))}
              />
            </div>
          </div>

          <div className="space-y-3 rounded-3 border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-body font-medium">{t('IMAP 收信配置')}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleSyncSmtpToImap}
              >
                <CopyCheck className="size-4" aria-hidden="true" />
                {t('使用与 SMTP 相同的账号与授权码同步到 IMAP')}
              </Button>
            </div>
            <Grid min="14rem">
              <FormField label={renderFieldLabel('imap.host', 'IMAP 收件服务器')} required htmlFor={`${baseId}-imapHost`}>
                <Input
                  id={`${baseId}-imapHost`}
                  value={values['imap.host'] ?? ''}
                  placeholder="imap.qq.com"
                  disabled={lockIdentityField('imap.host')}
                  onChange={(e) => setFieldValue('imap.host', e.target.value)}
                />
              </FormField>
              <FormField label={renderFieldLabel('imap.port', 'IMAP 端口')} required htmlFor={`${baseId}-imapPort`}>
                <Input
                  id={`${baseId}-imapPort`}
                  value={values['imap.port'] ?? ''}
                  placeholder="993"
                  onChange={(e) => setFieldValue('imap.port', e.target.value)}
                />
              </FormField>
            </Grid>
            <Grid min="14rem">
              <FormField label={renderFieldLabel('imap.user', 'IMAP 收件邮箱账号')} required htmlFor={`${baseId}-imapUser`}>
                <Input
                  id={`${baseId}-imapUser`}
                  value={values['imap.user'] ?? ''}
                  placeholder="bot@example.com"
                  disabled={lockIdentityField('imap.user')}
                  onChange={(e) => setFieldValue('imap.user', e.target.value)}
                />
              </FormField>
              <FormField
                label={renderFieldLabel('imap.password', 'IMAP 授权码 / 密码')}
                required={!isEdit || identityChanged}
                hint={isEdit ? t('留空保留原授权码；如使用环境变量请填 ${ENV_VAR}') : undefined}
                htmlFor={`${baseId}-imapPass`}
              >
                <Input
                  id={`${baseId}-imapPass`}
                  type="password"
                  autoComplete="off"
                  value={values['imap.password'] ?? ''}
                  placeholder={isEdit ? '••••••' : '授权码 / App Password'}
                  onChange={(e) => setFieldValue('imap.password', e.target.value)}
                />
              </FormField>
            </Grid>
            <div className="flex items-center justify-between gap-4">
              <label htmlFor={`${baseId}-imapTls`} className="text-body cursor-pointer">
                {renderFieldLabel('imap.tls', '启用 IMAP TLS')}
              </label>
              <Switch
                id={`${baseId}-imapTls`}
                checked={values['imap.tls'] !== 'false'}
                onCheckedChange={(checked) => setFieldValue('imap.tls', String(checked))}
              />
            </div>
          </div>

          <Disclosure summary={t('高级轮询、附件与 TLS 主机名设置')}>
            <div className="space-y-3 pt-2">
              <Grid min="14rem">
                <FormField label={renderFieldLabel('imap.mailbox', '监听邮箱文件夹')} htmlFor={`${baseId}-mailbox`}>
                  <Input
                    id={`${baseId}-mailbox`}
                    value={values['imap.mailbox'] ?? ''}
                    placeholder={DEFAULT_MAILBOX}
                    onChange={(e) => setFieldValue('imap.mailbox', e.target.value)}
                  />
                </FormField>
                <FormField label={renderFieldLabel('imap.checkInterval', '收件检查间隔 (ms)')} htmlFor={`${baseId}-checkInterval`}>
                  <Input
                    id={`${baseId}-checkInterval`}
                    value={values['imap.checkInterval'] ?? ''}
                    placeholder={String(DEFAULT_CHECK_INTERVAL_MS)}
                    onChange={(e) => setFieldValue('imap.checkInterval', e.target.value)}
                  />
                </FormField>
              </Grid>

              <Grid min="14rem">
                <FormField label={renderFieldLabel('imap.reconnectInterval', '断线重连间隔 (ms)')} htmlFor={`${baseId}-reconnectInterval`}>
                  <Input
                    id={`${baseId}-reconnectInterval`}
                    value={values['imap.reconnectInterval'] ?? ''}
                    placeholder={String(DEFAULT_RECONNECT_INTERVAL_MS)}
                    onChange={(e) => setFieldValue('imap.reconnectInterval', e.target.value)}
                  />
                </FormField>
                <FormField label={renderFieldLabel('attachments.maxFileSize', '最大附件大小 (Bytes)')} htmlFor={`${baseId}-maxFileSize`}>
                  <Input
                    id={`${baseId}-maxFileSize`}
                    value={values['attachments.maxFileSize'] ?? ''}
                    placeholder={String(DEFAULT_MAX_FILE_SIZE_BYTES)}
                    onChange={(e) => setFieldValue('attachments.maxFileSize', e.target.value)}
                  />
                </FormField>
              </Grid>

              <FormField label={renderFieldLabel('attachments.downloadPath', '附件保存目录')} htmlFor={`${baseId}-downloadPath`}>
                <Input
                  id={`${baseId}-downloadPath`}
                  value={values['attachments.downloadPath'] ?? ''}
                  placeholder={DEFAULT_DOWNLOAD_PATH}
                  onChange={(e) => setFieldValue('attachments.downloadPath', e.target.value)}
                />
              </FormField>

              <Grid min="14rem">
                <FormField label={renderFieldLabel('smtp.serverName', 'SMTP TLS 主机名')} htmlFor={`${baseId}-smtpServerName`}>
                  <Input
                    id={`${baseId}-smtpServerName`}
                    value={values['smtp.serverName'] ?? ''}
                    placeholder="smtp.qq.com"
                    onChange={(e) => setFieldValue('smtp.serverName', e.target.value)}
                  />
                </FormField>
                <FormField label={renderFieldLabel('imap.serverName', 'IMAP TLS 主机名')} htmlFor={`${baseId}-imapServerName`}>
                  <Input
                    id={`${baseId}-imapServerName`}
                    value={values['imap.serverName'] ?? ''}
                    placeholder="imap.qq.com"
                    onChange={(e) => setFieldValue('imap.serverName', e.target.value)}
                  />
                </FormField>
              </Grid>

              <div className="flex items-center justify-between gap-4">
                <label htmlFor={`${baseId}-markSeen`} className="text-body cursor-pointer">
                  {renderFieldLabel('imap.markSeen', '读取后标为已读')}
                </label>
                <Switch
                  id={`${baseId}-markSeen`}
                  checked={values['imap.markSeen'] !== 'false'}
                  onCheckedChange={(checked) => setFieldValue('imap.markSeen', String(checked))}
                />
              </div>

              <div className="flex items-center justify-between gap-4">
                <label htmlFor={`${baseId}-attachmentsEnabled`} className="text-body cursor-pointer">
                  {renderFieldLabel('attachments.enabled', '启用附件下载')}
                </label>
                <Switch
                  id={`${baseId}-attachmentsEnabled`}
                  checked={values['attachments.enabled'] === 'true'}
                  onCheckedChange={(checked) => setFieldValue('attachments.enabled', String(checked))}
                />
              </div>
            </div>
          </Disclosure>

          {!isEdit ? (
            <div className="flex items-center justify-between gap-4 rounded-3 border p-3">
              <label htmlFor={`${baseId}-autostart`} className="text-body font-medium cursor-pointer">
                {t('保存后立即启动邮件收发')}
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
  readonly target: EmailAccountView | null;
  readonly onClose: () => void;
  readonly onConfirm: (account: EmailAccountView) => Promise<void>;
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
      description={target ? t('确定删除邮箱账号「{0}」？运行时会停止 IMAP 轮询并从配置清单移除。', target.id) : ''}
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
                  ? (locale === 'en' ? 'Reachable' : '服务可达')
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
