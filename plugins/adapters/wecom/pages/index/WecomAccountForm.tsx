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
  Switch,
} from '@zhin.js/console-ui';
import { SecretInput } from '@zhin.js/client';
import { IconCheck, IconCopy, IconKey } from './icons.js';
import type { WecomWorkbenchMessages } from './messages.js';
import {
  DEFAULT_WECOM_API_BASE_URL,
  DEFAULT_WECOM_WEBHOOK_PATH,
  WECOM_WORKBENCH_DICTIONARY,
  buildWecomCallbackUrl,
  generateWecomEncodingAESKey,
  generateWecomToken,
  isWecomIdentityModified,
  validateAndBuildWecomAddPayload,
  validateAndBuildWecomEditPayload,
  type WecomConsoleTextParams,
  type WecomEditBaseline,
  type WecomFormState,
  type WecomSavePayload,
} from './workbench-model.js';

export interface WecomAccountFormProps {
  readonly mode: 'add' | 'edit';
  readonly values: WecomFormState;
  readonly baseline?: WecomEditBaseline;
  readonly autoStart: boolean;
  readonly idPattern?: string;
  readonly idHint?: string;
  readonly locale: 'zh-CN' | 'en';
  readonly msg: WecomWorkbenchMessages;
  readonly submitting: boolean;
  readonly error: string | null;
  readonly onChange: (next: WecomFormState) => void;
  readonly onAutoStartChange: (next: boolean) => void;
  readonly onValidationError: (message: string | null) => void;
  readonly onSubmit: (payload: WecomSavePayload, autoStart: boolean) => Promise<void>;
  readonly onCancel?: () => void;
}

export function createWecomDictionaryTranslator(
  locale: 'zh-CN' | 'en',
): (zh: string, ...args: WecomConsoleTextParams) => string {
  return (zh, ...args) => {
    const template = locale === 'en' ? (WECOM_WORKBENCH_DICTIONARY[zh] ?? zh) : zh;
    return template.replace(/\{(\d+)\}/gu, (match, indexStr) => {
      const value = args[Number(indexStr)];
      return value === undefined ? match : String(value);
    });
  };
}

export function WecomAccountForm({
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
}: WecomAccountFormProps) {
  const baseId = useId();
  const [copiedUrl, setCopiedUrl] = useState(false);

  const isEdit = mode === 'edit' && Boolean(baseline);
  const identityChanged = useMemo(
    () => (isEdit && baseline ? isWecomIdentityModified(values, baseline) : false),
    [baseline, isEdit, values],
  );
  const translator = useMemo(() => createWecomDictionaryTranslator(locale), [locale]);
  const callbackPreviewUrl = useMemo(
    () => buildWecomCallbackUrl(values.webhookPath),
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
        await navigator.clipboard.writeText(callbackPreviewUrl);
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
      ? validateAndBuildWecomEditPayload(values, baseline, translator, idPattern, idHint)
      : validateAndBuildWecomAddPayload(values, translator, idPattern, idHint);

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
              placeholder="wecom-corp"
              disabled={submitting}
              onChange={(event) => onChange({ ...values, id: event.target.value })}
            />
          </FormField>

          <FormField
            label={msg.formCorpIdLabel}
            htmlFor={`${baseId}-corpId`}
            required={!isEdit || !baseline?.hasMaskedCorpId}
          >
            <Input
              id={`${baseId}-corpId`}
              value={values.corpId}
              placeholder={isEdit && baseline?.hasMaskedCorpId ? keepMaskedPh : 'ww1234567890abcdef'}
              disabled={submitting}
              onChange={(event) => onChange({ ...values, corpId: event.target.value })}
            />
          </FormField>

          <FormField
            label={msg.formAgentIdLabel}
            htmlFor={`${baseId}-agentId`}
            required
          >
            <Input
              id={`${baseId}-agentId`}
              value={values.agentId}
              placeholder="1000002"
              disabled={submitting}
              onChange={(event) => onChange({ ...values, agentId: event.target.value })}
            />
          </FormField>

          <FormField
            label={msg.formSecretLabel}
            htmlFor={`${baseId}-secret`}
            required={!isEdit || (!baseline?.hasMaskedSecret && !baseline?.original.agentSecret)}
          >
            <SecretInput
              id={`${baseId}-secret`}
              value={values.agentSecret}
              placeholder={isEdit && baseline?.hasMaskedSecret ? keepMaskedPh : '${WECOM_AGENT_SECRET}'}
              disabled={submitting}
              onChange={(event) => onChange({ ...values, agentSecret: event.target.value })}
            />
          </FormField>
        </Grid>

        <Grid min="14rem">
          <FormField
            label={msg.formTokenLabel}
            htmlFor={`${baseId}-token`}
            required={!isEdit || (!baseline?.hasMaskedToken && !baseline?.original.token)}
          >
            <div className="flex items-center gap-2">
              <Input
                id={`${baseId}-token`}
                value={values.token}
                placeholder={isEdit && baseline?.hasMaskedToken ? keepMaskedPh : '24-char random token'}
                disabled={submitting}
                className="min-w-0 flex-1"
                onChange={(event) => onChange({ ...values, token: event.target.value })}
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={submitting}
                onClick={() => onChange({ ...values, token: generateWecomToken(24) })}
                className="console-touch"
              >
                <IconKey />
                {msg.formGenerateToken}
              </Button>
            </div>
          </FormField>

          <FormField
            label={msg.formAesKeyLabel}
            htmlFor={`${baseId}-aesKey`}
            required={!isEdit || (!baseline?.hasMaskedAesKey && !baseline?.original.encodingAESKey)}
          >
            <div className="flex items-center gap-2">
              <Input
                id={`${baseId}-aesKey`}
                value={values.encodingAESKey}
                placeholder={isEdit && baseline?.hasMaskedAesKey ? keepMaskedPh : '43 alphanumeric chars'}
                disabled={submitting}
                className="min-w-0 flex-1"
                onChange={(event) => onChange({ ...values, encodingAESKey: event.target.value })}
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={submitting}
                onClick={() => onChange({ ...values, encodingAESKey: generateWecomEncodingAESKey() })}
                className="console-touch"
              >
                <IconKey />
                {msg.formGenerateAesKey}
              </Button>
            </div>
          </FormField>
        </Grid>

        <FormField
          label={msg.formWebhookPathLabel}
          htmlFor={`${baseId}-webhookPath`}
        >
          <Input
            id={`${baseId}-webhookPath`}
            value={values.webhookPath}
            placeholder={DEFAULT_WECOM_WEBHOOK_PATH}
            disabled={submitting}
            onChange={(event) => onChange({ ...values, webhookPath: event.target.value })}
          />
        </FormField>

        <div className="rounded-sub bg-sunken p-3 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1 flex flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">{msg.formWebhookPreviewLabel}</span>
            <CodeText className="break-all">{callbackPreviewUrl}</CodeText>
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

        <Disclosure title={msg.formAdvancedToggle}>
          <Grid min="14rem">
            <FormField label={msg.formApiBaseLabel} htmlFor={`${baseId}-apiBase`}>
              <Input
                id={`${baseId}-apiBase`}
                value={values.apiBaseUrl}
                placeholder={DEFAULT_WECOM_API_BASE_URL}
                disabled={submitting}
                onChange={(event) => onChange({ ...values, apiBaseUrl: event.target.value })}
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
