import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  CodeText,
  ContentStack,
  FormField,
  Grid,
  Input,
  SelectField,
  Switch,
} from '@zhin.js/ui';
import { SecretInput, useCurrentLocale } from '@zhin.js/client';
import { CheckIcon, CopyIcon, KeyRoundIcon, SparklesIcon, WebhookIcon } from './icons.js';
import { WECHAT_MP_WORKBENCH_MESSAGES } from './messages.js';
import {
  buildWebhookCallbackUrl,
  copyText,
  EMPTY_WECHAT_MP_DEFAULTS,
  generateEncodingAESKey,
  generateVerificationToken,
} from './rpc.js';
import type {
  WechatMpAccountFormValues,
  WechatMpEncryptMode,
  WechatMpReplyMode,
  WechatMpWorkbenchDefaults,
} from './types.js';

export interface WechatMpAccountFormProps {
  readonly mode: 'add' | 'edit' | 'replace';
  readonly values: WechatMpAccountFormValues;
  readonly defaults?: WechatMpWorkbenchDefaults;
  readonly onChange: (next: WechatMpAccountFormValues) => void;
  readonly onSubmit: (effectiveOp: 'add' | 'update' | 'replace') => void | Promise<void>;
  readonly onCancel?: () => void;
  readonly submitting: boolean;
  readonly error: string | null;
  readonly originalId?: string;
  readonly originalAppId?: string;
  readonly submitLabel: string;
  readonly replaceLabel?: string;
  readonly idPrefix: string;
  readonly localeOverride?: 'zh-CN' | 'en';
}

type WechatMpMessages = typeof WECHAT_MP_WORKBENCH_MESSAGES['zh-CN'] | typeof WECHAT_MP_WORKBENCH_MESSAGES['en'];

export function validateWechatMpForm(
  values: WechatMpAccountFormValues,
  effectiveOp: 'add' | 'update' | 'replace',
  msg: WechatMpMessages,
  defaults: WechatMpWorkbenchDefaults = EMPTY_WECHAT_MP_DEFAULTS,
): string | null {
  const trimmedId = values.id.trim();
  const trimmedAppId = values.appId.trim();
  const trimmedSecret = values.appSecret.trim();
  const trimmedToken = values.token.trim();
  const trimmedAesKey = values.encodingAESKey.trim();
  const requiresAppId = effectiveOp === 'add' || effectiveOp === 'replace';
  const requiresSecrets = effectiveOp === 'add';
  const timeoutNum = Number(values.passiveReplyTimeoutMs.trim() || String(defaults.passiveReplyTimeoutMs));

  if (!trimmedId) return msg.validationIdRequired;
  if (requiresAppId && !trimmedAppId) return msg.validationAppIdRequired;
  if (requiresSecrets && !trimmedSecret) return msg.validationSecretRequired;
  if (requiresSecrets && !trimmedToken) return msg.validationTokenRequired;
  if (values.encryptMode !== 'plain') {
    if (requiresSecrets && !trimmedAesKey) return msg.validationAesRequired;
    if (trimmedAesKey && !/^[A-Za-z0-9]{43}$/u.test(trimmedAesKey)) {
      return msg.validationAesLength.replace('{len}', String(trimmedAesKey.length));
    }
  }
  if (!Number.isFinite(timeoutNum) || timeoutNum < 500 || timeoutNum > 5000) {
    return msg.validationTimeoutRange;
  }
  return null;
}

export function WechatMpAccountForm({
  mode,
  values,
  defaults = EMPTY_WECHAT_MP_DEFAULTS,
  onChange,
  onSubmit,
  onCancel,
  submitting,
  error,
  originalId,
  originalAppId,
  submitLabel,
  replaceLabel,
  idPrefix,
  localeOverride,
}: WechatMpAccountFormProps) {
  const detectedLocale = useCurrentLocale();
  const locale = localeOverride ?? (detectedLocale === 'en' ? 'en' : 'zh-CN');
  const msg = WECHAT_MP_WORKBENCH_MESSAGES[locale];
  const [copiedField, setCopiedField] = useState<'url' | 'token' | 'aes' | null>(null);
  const [generatorError, setGeneratorError] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const liveWebhookUrl = useMemo(() => buildWebhookCallbackUrl(values.path || defaults.path), [values.path, defaults.path]);

  const identityChanged = mode === 'edit' && (
    (originalId !== undefined && values.id.trim() !== originalId)
    || (values.appId.trim().length > 0 && values.appId.trim() !== (originalAppId ?? ''))
    || values.appSecret.trim().length > 0
  );

  const effectiveOp: 'add' | 'update' | 'replace' = mode === 'add'
    ? 'add'
    : mode === 'replace' || identityChanged
      ? 'replace'
      : 'update';

  const requiresAppId = effectiveOp === 'add' || effectiveOp === 'replace';
  const requiresSecrets = effectiveOp === 'add';
  const displayError = error ?? generatorError;

  const handleCopy = async (field: 'url' | 'token' | 'aes', text: string) => {
    const ok = await copyText(text);
    if (ok) {
      setCopiedField(field);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedField((prev) => (prev === field ? null : prev)), 2000);
    }
  };

  const handleGenerateToken = () => {
    try {
      setGeneratorError(null);
      onChange({ ...values, token: generateVerificationToken(locale) });
    } catch (err) {
      setGeneratorError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleGenerateAesKey = () => {
    try {
      setGeneratorError(null);
      onChange({ ...values, encodingAESKey: generateEncodingAESKey(locale) });
    } catch (err) {
      setGeneratorError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setGeneratorError(null);
    void onSubmit(effectiveOp);
  };

  return (
    <form onSubmit={handleFormSubmit}>
      <ContentStack gap="stack">
        {displayError ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{displayError}</AlertDescription>
          </Alert>
        ) : null}

        {identityChanged ? (
          <Alert variant="warning">
            <AlertDescription>{msg.formIdentityNotice}</AlertDescription>
          </Alert>
        ) : null}

        <Grid min="14rem">
          <FormField
            label={msg.formIdLabel}
            hint={msg.formIdHint}
            required
            htmlFor={`${idPrefix}-id`}
          >
            <Input
              id={`${idPrefix}-id`}
              value={values.id}
              onChange={(event) => onChange({ ...values, id: event.target.value })}
              placeholder={msg.formIdPlaceholder}
              disabled={submitting}
              autoComplete="off"
            />
          </FormField>

          <FormField
            label={msg.formAppIdLabel}
            required={requiresAppId}
            hint={mode === 'edit' && !originalAppId ? msg.formAppIdEditHint : undefined}
            htmlFor={`${idPrefix}-appid`}
          >
            <Input
              id={`${idPrefix}-appid`}
              value={values.appId}
              onChange={(event) => onChange({ ...values, appId: event.target.value })}
              placeholder={msg.formAppIdPlaceholder}
              disabled={submitting}
              autoComplete="off"
            />
          </FormField>

          <FormField
            label={msg.formSecretLabel}
            required={requiresSecrets}
            hint={mode !== 'add' ? msg.formSecretEditPlaceholder : undefined}
            htmlFor={`${idPrefix}-secret`}
          >
            <SecretInput
              id={`${idPrefix}-secret`}
              value={values.appSecret}
              onChange={(event) => onChange({ ...values, appSecret: event.target.value })}
              placeholder={mode !== 'add' ? '••••••' : msg.formSecretPlaceholder}
              disabled={submitting}
              autoComplete="new-password"
            />
          </FormField>

          <FormField
            label={msg.formPathLabel}
            htmlFor={`${idPrefix}-path`}
          >
            <Input
              id={`${idPrefix}-path`}
              value={values.path}
              onChange={(event) => onChange({ ...values, path: event.target.value })}
              placeholder={msg.formPathPlaceholder}
              disabled={submitting}
            />
          </FormField>
        </Grid>

        <ContentStack gap="tight" className="rounded-sub bg-sunken p-4">
          <FormField label={msg.formPathPreviewLabel}>
            <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
              <ContentStack direction="row" gap="tight" align="center" className="min-w-0 flex-1">
                <WebhookIcon />
                <CodeText className="break-all">{liveWebhookUrl}</CodeText>
              </ContentStack>
              <Button
                type="button"
                variant="white"
                size="sm"
                disabled={submitting}
                onClick={() => void handleCopy('url', liveWebhookUrl)}
                className="console-touch"
              >
                {copiedField === 'url' ? <CheckIcon /> : <CopyIcon />}
                {copiedField === 'url' ? msg.pipeCopiedUrl : msg.formCopyUrl}
              </Button>
            </ContentStack>
          </FormField>
        </ContentStack>

        <FormField
          label={msg.formTokenLabel}
          required={requiresSecrets}
          htmlFor={`${idPrefix}-token`}
        >
          <ContentStack direction="row" gap="tight" align="center" wrap>
            <Input
              id={`${idPrefix}-token`}
              className="min-w-0 flex-1"
              value={values.token}
              onChange={(event) => onChange({ ...values, token: event.target.value })}
              placeholder={mode !== 'add' ? msg.formTokenEditPlaceholder : msg.formTokenPlaceholder}
              disabled={submitting}
              autoComplete="off"
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={submitting}
              onClick={handleGenerateToken}
              className="console-touch"
            >
              <SparklesIcon />
              {msg.guideGenTokenBtn}
            </Button>
            {values.token ? (
              <Button
                type="button"
                variant="white"
                size="sm"
                disabled={submitting}
                onClick={() => void handleCopy('token', values.token)}
                className="console-touch"
              >
                {copiedField === 'token' ? <CheckIcon /> : <CopyIcon />}
                {copiedField === 'token' ? msg.pipeCopiedUrl : msg.formCopyValue}
              </Button>
            ) : null}
          </ContentStack>
        </FormField>

        <Grid min="14rem">
          <FormField label={msg.formEncryptModeLabel} htmlFor={`${idPrefix}-encrypt-mode`}>
            <SelectField
              id={`${idPrefix}-encrypt-mode`}
              value={values.encryptMode}
              disabled={submitting}
              onValueChange={(next) => {
                if (next === 'plain' || next === 'compatible' || next === 'secure') {
                  onChange({ ...values, encryptMode: next as WechatMpEncryptMode });
                }
              }}
              options={[
                { value: 'plain', label: msg.encryptPlain },
                { value: 'compatible', label: msg.encryptCompatible },
                { value: 'secure', label: msg.encryptSecure },
              ]}
            />
          </FormField>

          <FormField label={msg.formReplyModeLabel} htmlFor={`${idPrefix}-reply-mode`}>
            <SelectField
              id={`${idPrefix}-reply-mode`}
              value={values.replyMode}
              disabled={submitting}
              onValueChange={(next) => {
                if (next === 'passive' || next === 'customer_service') {
                  onChange({ ...values, replyMode: next as WechatMpReplyMode });
                }
              }}
              options={[
                { value: 'passive', label: msg.replyPassive },
                { value: 'customer_service', label: msg.replyCustomerService },
              ]}
            />
          </FormField>
        </Grid>

        <FormField
          label={(
            <span className="inline-flex items-center gap-2">
              <span>{msg.formAesKeyLabel}</span>
              <Badge variant={values.encodingAESKey.length === 43 ? 'success' : 'secondary'}>
                <span className="tabular-nums">{`${values.encodingAESKey.length}/43`}</span>
              </Badge>
            </span>
          )}
          required={values.encryptMode !== 'plain' && requiresSecrets}
          htmlFor={`${idPrefix}-aes-key`}
        >
          <ContentStack direction="row" gap="tight" align="center" wrap>
            <Input
              id={`${idPrefix}-aes-key`}
              className="min-w-0 flex-1"
              value={values.encodingAESKey}
              onChange={(event) => onChange({ ...values, encodingAESKey: event.target.value })}
              placeholder={mode !== 'add' ? msg.formAesKeyEditPlaceholder : msg.formAesKeyPlaceholder}
              disabled={submitting}
              autoComplete="off"
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={submitting}
              onClick={handleGenerateAesKey}
              className="console-touch"
            >
              <KeyRoundIcon />
              {msg.guideGenAesBtn}
            </Button>
            {values.encodingAESKey ? (
              <Button
                type="button"
                variant="white"
                size="sm"
                disabled={submitting}
                onClick={() => void handleCopy('aes', values.encodingAESKey)}
                className="console-touch"
              >
                {copiedField === 'aes' ? <CheckIcon /> : <CopyIcon />}
                {copiedField === 'aes' ? msg.pipeCopiedUrl : msg.formCopyValue}
              </Button>
            ) : null}
          </ContentStack>
        </FormField>

        <Grid min="14rem">
          <FormField label={msg.formTimeoutLabel} htmlFor={`${idPrefix}-timeout`}>
            <Input
              id={`${idPrefix}-timeout`}
              type="number"
              value={values.passiveReplyTimeoutMs}
              onChange={(event) => onChange({ ...values, passiveReplyTimeoutMs: event.target.value })}
              disabled={submitting}
            />
          </FormField>

          <FormField label={msg.formPrefixLabel} htmlFor={`${idPrefix}-prefix`}>
            <Input
              id={`${idPrefix}-prefix`}
              value={values.commandPrefix}
              onChange={(event) => onChange({ ...values, commandPrefix: event.target.value })}
              placeholder={msg.formPrefixPlaceholder}
              disabled={submitting}
            />
          </FormField>
        </Grid>

        {mode === 'add' ? (
          <ContentStack direction="row" gap="stack" align="center" justify="between" className="rounded-sub bg-sunken p-3">
            <span className="text-sm font-medium text-foreground">{msg.formStartAfterAddLabel}</span>
            <Switch
              id={`${idPrefix}-start-after-add`}
              checked={values.startAfterAdd}
              disabled={submitting}
              aria-label={msg.formStartAfterAddLabel}
              onCheckedChange={(checked) => onChange({ ...values, startAfterAdd: Boolean(checked) })}
              className="console-touch"
            />
          </ContentStack>
        ) : null}

        <ContentStack direction="row" gap="tight" justify="end" wrap className="pt-2">
          {onCancel ? (
            <Button
              type="button"
              variant="secondary"
              disabled={submitting}
              onClick={onCancel}
              className="console-touch"
            >
              {msg.cancelBtn}
            </Button>
          ) : null}
          <Button
            type="submit"
            variant="primary"
            loading={submitting}
            disabled={submitting}
            className="console-touch"
          >
            {effectiveOp === 'replace' && replaceLabel ? replaceLabel : submitLabel}
          </Button>
        </ContentStack>
      </ContentStack>
    </form>
  );
}
