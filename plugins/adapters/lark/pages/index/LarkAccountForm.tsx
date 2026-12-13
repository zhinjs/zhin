import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import {
  Alert,
  AlertDescription,
  Button,
  CodeText,
  ContentStack,
  Disclosure,
  FormField,
  Grid,
  Input,
  Segmented,
  SelectField,
  Switch,
} from '@zhin.js/console-ui';
import type { LarkSdkLogLevel } from '../../src/sdk-logger.js';
import { IconCheck, IconCopy, IconKey } from './icons.js';
import type { LarkWorkbenchMessages } from './messages.js';
import {
  DEFAULT_LARK_STREAMING_INTERVAL_MS,
  DEFAULT_LARK_WEBHOOK_PATH,
  LARK_WORKBENCH_DICTIONARY,
  applyLarkRegionSelection,
  buildLarkWebhookUrl,
  defaultLarkApiBase,
  generateLarkSecret,
  isLarkIdentityModified,
  validateAndBuildLarkAddPayload,
  validateAndBuildLarkEditPayload,
  type LarkConsoleTextParams,
  type LarkConnectionMode,
  type LarkEditBaseline,
  type LarkFormState,
  type LarkSavePayload,
} from './workbench-model.js';

export interface LarkAccountFormProps {
  readonly mode: 'add' | 'edit';
  readonly values: LarkFormState;
  readonly baseline?: LarkEditBaseline;
  readonly autoStart: boolean;
  readonly idPattern?: string;
  readonly idHint?: string;
  readonly locale: 'zh-CN' | 'en';
  readonly msg: LarkWorkbenchMessages;
  readonly submitting: boolean;
  readonly error: string | null;
  readonly onChange: (next: LarkFormState) => void;
  readonly onAutoStartChange: (next: boolean) => void;
  readonly onValidationError: (message: string | null) => void;
  readonly onSubmit: (payload: LarkSavePayload, autoStart: boolean) => Promise<void>;
  readonly onCancel?: () => void;
}

const LOG_LEVEL_OPTIONS: Readonly<Record<'zh-CN' | 'en', readonly { readonly value: LarkSdkLogLevel; readonly label: string }[]>> = {
  'zh-CN': [
    { value: 'fatal', label: 'fatal (致命错误)' },
    { value: 'error', label: 'error (错误，默认)' },
    { value: 'warn', label: 'warn (警告)' },
    { value: 'info', label: 'info (信息)' },
    { value: 'debug', label: 'debug (调试)' },
    { value: 'trace', label: 'trace (跟踪)' },
  ],
  en: [
    { value: 'fatal', label: 'fatal (Fatal only)' },
    { value: 'error', label: 'error (Default)' },
    { value: 'warn', label: 'warn (Warnings)' },
    { value: 'info', label: 'info (Info)' },
    { value: 'debug', label: 'debug (Debug)' },
    { value: 'trace', label: 'trace (Trace)' },
  ],
};

export function createLarkDictionaryTranslator(
  locale: 'zh-CN' | 'en',
): (zh: string, ...args: LarkConsoleTextParams) => string {
  return (zh, ...args) => {
    const template = locale === 'en' ? (LARK_WORKBENCH_DICTIONARY[zh] ?? zh) : zh;
    return template.replace(/\{(\d+)\}/gu, (match, indexStr) => {
      const value = args[Number(indexStr)];
      return value === undefined ? match : String(value);
    });
  };
}

export function LarkAccountForm({
  mode,
  values,
  baseline,
  autoStart,
  idPattern,
  idHint,
  locale,
  msg,
  submitting,
  error,
  onChange,
  onAutoStartChange,
  onValidationError,
  onSubmit,
  onCancel,
}: LarkAccountFormProps) {
  const baseId = useId();
  const [copiedUrl, setCopiedUrl] = useState(false);

  const isEdit = mode === 'edit' && Boolean(baseline);
  const identityChanged = useMemo(
    () => (isEdit && baseline ? isLarkIdentityModified(values, baseline) : false),
    [baseline, isEdit, values],
  );
  const translator = useMemo(() => createLarkDictionaryTranslator(locale), [locale]);
  const webhookPreviewUrl = useMemo(
    () => buildLarkWebhookUrl(values.webhookPath),
    [values.webhookPath],
  );

  useEffect(() => {
    if (!copiedUrl) return undefined;
    const timer = window.setTimeout(() => setCopiedUrl(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copiedUrl]);

  const handleCopyPreview = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(webhookPreviewUrl);
        setCopiedUrl(true);
      }
    } catch {
      // Clipboard may fail outside HTTPS or user gesture
    }
  };

  const handleFormSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;

    const validation = isEdit && baseline
      ? validateAndBuildLarkEditPayload(values, baseline, translator, idPattern, idHint)
      : validateAndBuildLarkAddPayload(values, translator, idPattern, idHint);

    if (!validation.ok) {
      onValidationError(validation.error);
      return;
    }

    onValidationError(null);
    void onSubmit(validation.payload, mode === 'add' && autoStart);
  };

  const keepMaskedPh = msg.formKeepMaskedHint;
  const submitLabel = submitting
    ? msg.formSaving
    : mode === 'add'
      ? msg.formSaveAdd
      : identityChanged
        ? msg.formSaveReplace
        : msg.formSaveEdit;

  return (
    <form onSubmit={handleFormSubmit}>
      <ContentStack gap="stack">
        {error ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        {isEdit && identityChanged ? (
          <Alert variant="warning">
            <AlertDescription>{msg.formReplaceWarn}</AlertDescription>
          </Alert>
        ) : null}

        <Grid min="14rem">
          <FormField
            label={msg.formIdLabel}
            htmlFor={`${baseId}-id`}
            required
            hint={msg.formIdHelp}
          >
            <Input
              id={`${baseId}-id`}
              value={values.id}
              placeholder="feishu-main"
              disabled={submitting}
              onChange={(event) => onChange({ ...values, id: event.target.value })}
            />
          </FormField>

          <FormField label={msg.formRegionLabel}>
            <Segmented
              aria-label={msg.formRegionLabel}
              value={values.isFeishu ? 'feishu' : 'lark'}
              onValueChange={(next) => onChange(applyLarkRegionSelection(values, next !== 'lark'))}
              options={[
                { value: 'feishu', label: msg.regionCn },
                { value: 'lark', label: msg.regionGlobal },
              ]}
            />
          </FormField>

          <FormField label={msg.formModeLabel}>
            <Segmented
              aria-label={msg.formModeLabel}
              value={values.mode}
              onValueChange={(next) =>
                onChange({ ...values, mode: (next === 'webhook' ? 'webhook' : 'websocket') as LarkConnectionMode })
              }
              options={[
                { value: 'websocket', label: msg.modeWsShort },
                { value: 'webhook', label: msg.modeWebhookShort },
              ]}
            />
          </FormField>

          <FormField
            label={msg.formAppIdLabel}
            htmlFor={`${baseId}-appId`}
            required={!isEdit || !baseline?.hasMaskedAppId || identityChanged}
          >
            <Input
              id={`${baseId}-appId`}
              value={values.appId}
              placeholder={isEdit && baseline?.hasMaskedAppId && !identityChanged ? keepMaskedPh : 'cli_a1b2c3d4e5f6'}
              disabled={submitting}
              onChange={(event) => onChange({ ...values, appId: event.target.value })}
            />
          </FormField>

          <FormField
            label={msg.formAppSecretLabel}
            htmlFor={`${baseId}-appSecret`}
            required={!isEdit || identityChanged}
          >
            <Input
              id={`${baseId}-appSecret`}
              type="password"
              value={values.appSecret}
              placeholder={isEdit && baseline?.hasMaskedAppSecret && !identityChanged ? keepMaskedPh : '${LARK_APP_SECRET}'}
              disabled={submitting}
              onChange={(event) => onChange({ ...values, appSecret: event.target.value })}
            />
          </FormField>
        </Grid>

        <Disclosure title={msg.formCryptoDisclosure} defaultOpen={values.mode === 'webhook'}>
          <ContentStack gap="stack">
            {values.mode === 'websocket' ? (
              <span className="text-xs text-muted-foreground">{msg.formWsOptionalHint}</span>
            ) : null}

            <Grid min="14rem">
              <FormField label={msg.formEncryptKeyLabel} htmlFor={`${baseId}-encryptKey`}>
                <div className="flex items-center gap-2">
                  <Input
                    id={`${baseId}-encryptKey`}
                    value={values.encryptKey}
                    placeholder={isEdit && baseline?.hasMaskedEncryptKey && !identityChanged ? keepMaskedPh : '32-char Encrypt Key'}
                    disabled={submitting}
                    className="min-w-0 flex-1"
                    onChange={(event) => onChange({ ...values, encryptKey: event.target.value })}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={submitting}
                    onClick={() => onChange({ ...values, encryptKey: generateLarkSecret(32) })}
                    className="console-touch"
                  >
                    <IconKey />
                    {msg.formGenerateSecret}
                  </Button>
                </div>
              </FormField>

              <FormField label={msg.formVerifyTokenLabel} htmlFor={`${baseId}-verifyToken`}>
                <div className="flex items-center gap-2">
                  <Input
                    id={`${baseId}-verifyToken`}
                    value={values.verificationToken}
                    placeholder={isEdit && baseline?.hasMaskedVerificationToken && !identityChanged ? keepMaskedPh : '24-char Verify Token'}
                    disabled={submitting}
                    className="min-w-0 flex-1"
                    onChange={(event) => onChange({ ...values, verificationToken: event.target.value })}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={submitting}
                    onClick={() => onChange({ ...values, verificationToken: generateLarkSecret(24) })}
                    className="console-touch"
                  >
                    <IconKey />
                    {msg.formGenerateSecret}
                  </Button>
                </div>
              </FormField>
            </Grid>

            <FormField label={msg.formWebhookPathLabel} htmlFor={`${baseId}-webhookPath`}>
              <Input
                id={`${baseId}-webhookPath`}
                value={values.webhookPath}
                placeholder={DEFAULT_LARK_WEBHOOK_PATH}
                disabled={submitting}
                onChange={(event) => onChange({ ...values, webhookPath: event.target.value })}
              />
            </FormField>

            <div className="rounded-sub bg-sunken p-3 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1 flex flex-col gap-1">
                <span className="text-xs font-medium text-muted-foreground">{msg.formWebhookPreviewLabel}</span>
                <CodeText className="break-all">{webhookPreviewUrl}</CodeText>
              </div>
              <Button
                type="button"
                variant="white"
                size="sm"
                onClick={() => void handleCopyPreview()}
                className="console-touch"
              >
                {copiedUrl ? <IconCheck /> : <IconCopy />}
                {copiedUrl ? msg.pipeCopied : msg.pipeCopyCallback}
              </Button>
            </div>
          </ContentStack>
        </Disclosure>

        <Disclosure title={msg.formAdvancedDisclosure}>
          <ContentStack gap="stack">
            <Grid min="14rem">
              <FormField label={msg.formLogLevelLabel} htmlFor={`${baseId}-logLevel`}>
                <SelectField
                  id={`${baseId}-logLevel`}
                  value={values.logLevel}
                  disabled={submitting}
                  options={LOG_LEVEL_OPTIONS[locale].map((opt) => ({
                    value: opt.value,
                    label: opt.label,
                  }))}
                  onValueChange={(next) => onChange({ ...values, logLevel: next as LarkSdkLogLevel })}
                />
              </FormField>

              <FormField label={msg.formApiBaseLabel} htmlFor={`${baseId}-apiBase`}>
                <Input
                  id={`${baseId}-apiBase`}
                  value={values.apiBaseUrl}
                  placeholder={defaultLarkApiBase(values.isFeishu)}
                  disabled={submitting}
                  onChange={(event) => onChange({ ...values, apiBaseUrl: event.target.value })}
                />
              </FormField>

              <FormField label={msg.formStreamingIntervalLabel} htmlFor={`${baseId}-streamMs`}>
                <Input
                  id={`${baseId}-streamMs`}
                  value={values.streamingIntervalMs}
                  placeholder={DEFAULT_LARK_STREAMING_INTERVAL_MS}
                  disabled={submitting}
                  onChange={(event) => onChange({ ...values, streamingIntervalMs: event.target.value })}
                />
              </FormField>

              <FormField
                label={msg.formPrefixLabel}
                htmlFor={`${baseId}-prefix`}
                hint={msg.formPrefixHelp}
              >
                <Input
                  id={`${baseId}-prefix`}
                  value={values.commandPrefix}
                  placeholder="/ "
                  disabled={submitting}
                  onChange={(event) => onChange({ ...values, commandPrefix: event.target.value })}
                />
              </FormField>
            </Grid>

            <div className="flex items-center justify-between gap-4 rounded-sub bg-sunken p-3">
              <div className="flex flex-col gap-1">
                <span className="text-sm font-medium text-foreground">{msg.formStreamingLabel}</span>
                <span className="text-xs text-muted-foreground">{msg.formStreamingHelp}</span>
              </div>
              <Switch
                checked={values.streaming}
                disabled={submitting}
                aria-label={msg.formStreamingLabel}
                onCheckedChange={(checked) => onChange({ ...values, streaming: checked })}
                className="console-touch"
              />
            </div>
          </ContentStack>
        </Disclosure>

        {mode === 'add' ? (
          <div className="flex items-center justify-between gap-4 rounded-sub bg-sunken p-3">
            <div className="flex flex-col gap-1">
              <span className="text-sm font-medium text-foreground">{msg.formAutoStartLabel}</span>
              <span className="text-xs text-muted-foreground">{msg.formAutoStartHelp}</span>
            </div>
            <Switch
              checked={autoStart}
              disabled={submitting}
              aria-label={msg.formAutoStartLabel}
              onCheckedChange={onAutoStartChange}
              className="console-touch"
            />
          </div>
        ) : null}

        <div className="flex items-center justify-end gap-2 pt-2">
          {onCancel ? (
            <Button type="button" variant="white" disabled={submitting} onClick={onCancel}>
              {msg.formCancel}
            </Button>
          ) : null}
          <Button type="submit" variant="primary" loading={submitting}>
            {submitLabel}
          </Button>
        </div>
      </ContentStack>
    </form>
  );
}
