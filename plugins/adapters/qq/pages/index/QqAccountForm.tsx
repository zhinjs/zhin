import { useState, type FormEvent } from 'react';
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
  SelectField,
  Switch,
} from '@zhin.js/console-ui';
import { useLocale } from '@zhin.js/client';
import { IconCheck, IconCopy } from './icons.js';
import { QQ_WORKBENCH_MESSAGES } from './messages.js';
import {
  ALL_QQ_INTENTS,
  buildWebhookPreviewUrl,
  presetsForQqKind,
} from './rpc.js';
import type {
  QqBotKind,
  QqCommandPrefixMode,
  QqConnectionMode,
  QqEndpointFormValues,
  QqIntent,
  QqSdkLogLevel,
} from './types.js';

export interface QqAccountFormProps {
  readonly mode: 'add' | 'edit' | 'replace';
  readonly values: QqEndpointFormValues;
  readonly onChange: (next: QqEndpointFormValues) => void;
  readonly onSubmit: (effectiveMode: 'add' | 'update' | 'replace') => void | Promise<void>;
  readonly onCancel?: () => void;
  readonly submitting: boolean;
  readonly error: string | null;
  readonly originalId?: string;
  readonly originalAppid?: string;
  readonly secretConfigured?: boolean;
  readonly submitLabel: string;
  readonly replaceLabel?: string;
  readonly idPrefix: string;
}

const LOG_LEVEL_OPTIONS: readonly { readonly value: QqSdkLogLevel; readonly labelZh: string; readonly labelEn: string }[] = [
  { value: 'off', labelZh: '关闭 (off，默认)', labelEn: 'Off (default)' },
  { value: 'error', labelZh: '错误 (error)', labelEn: 'Error (error)' },
  { value: 'warn', labelZh: '警告 (warn)', labelEn: 'Warn (warn)' },
  { value: 'info', labelZh: '信息 (info)', labelEn: 'Info (info)' },
  { value: 'debug', labelZh: '调试 (debug)', labelEn: 'Debug (debug)' },
  { value: 'trace', labelZh: '跟踪 (trace)', labelEn: 'Trace (trace)' },
  { value: 'fatal', labelZh: '致命 (fatal)', labelEn: 'Fatal (fatal)' },
  { value: 'mark', labelZh: '标记 (mark)', labelEn: 'Mark (mark)' },
];

export function validateQqForm(
  values: QqEndpointFormValues,
  formMode: 'add' | 'edit' | 'replace',
  msg: typeof QQ_WORKBENCH_MESSAGES['zh-CN'] | typeof QQ_WORKBENCH_MESSAGES['en'],
): string | null {
  if (!values.id.trim()) return msg.validationIdRequired;
  if (!values.appid.trim()) return msg.validationAppIdRequired;
  if (formMode === 'add' && !values.secret.trim()) {
    return msg.validationSecretRequired;
  }
  if (values.prefixMode === 'custom' && !values.commandPrefix.trim()) {
    return msg.validationPrefixCustomEmpty;
  }
  if (values.intents.length === 0) {
    return msg.validationIntentsEmpty;
  }
  const hasPort = values.streamProxyPort.trim().length > 0;
  const hasServerName = values.streamProxyServerName.trim().length > 0;
  if (hasPort !== hasServerName) {
    return msg.validationProxyPair;
  }
  return null;
}

export function QqAccountForm({
  mode,
  values,
  onChange,
  onSubmit,
  onCancel,
  submitting,
  error,
  originalId,
  originalAppid,
  secretConfigured,
  submitLabel,
  replaceLabel,
  idPrefix,
}: QqAccountFormProps) {
  const { locale } = useLocale();
  const msg = QQ_WORKBENCH_MESSAGES[locale];
  const [copiedUrl, setCopiedUrl] = useState(false);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const webhookPreview = buildWebhookPreviewUrl(origin, values.webhookPath);
  const identityChanged = mode === 'edit' && (
    (originalId !== undefined && values.id.trim() !== originalId)
    || (originalAppid !== undefined && values.appid.trim() !== originalAppid)
    || values.secret.trim().length > 0
  );
  const effectiveOp: 'add' | 'update' | 'replace' = mode === 'add'
    ? 'add'
    : mode === 'replace' || identityChanged
      ? 'replace'
      : 'update';
  const requiresSecretForSubmit = effectiveOp === 'add';

  const handleCopyWebhook = async () => {
    try {
      await navigator.clipboard.writeText(webhookPreview);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      setCopiedUrl(false);
    }
  };

  const toggleIntent = (intent: QqIntent) => {
    const exists = values.intents.includes(intent);
    const next = exists
      ? values.intents.filter(item => item !== intent)
      : [...values.intents, intent];
    onChange({ ...values, intents: next });
  };

  const handleKindChange = (nextKindRaw: string) => {
    const nextKind: QqBotKind = nextKindRaw === 'private' ? 'private' : 'public';
    onChange({
      ...values,
      botKind: nextKind,
      intents: [...presetsForQqKind(nextKind)],
    });
  };

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void onSubmit(effectiveOp);
  };

  return (
    <form onSubmit={handleFormSubmit}>
      <ContentStack gap="stack">
        {error ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        {identityChanged ? (
          <Alert variant="warning">
            <AlertDescription>{msg.identityNotice}</AlertDescription>
          </Alert>
        ) : null}

        {mode === 'add' ? (
          <Alert>
            <AlertDescription>{msg.manualNoteNoToken}</AlertDescription>
          </Alert>
        ) : null}

        <Grid min="14rem">
          <FormField
            label={msg.formEndpointIdLabel}
            hint={msg.formEndpointIdHint}
            required
            htmlFor={`${idPrefix}-id`}
          >
            <Input
              id={`${idPrefix}-id`}
              value={values.id}
              onChange={(event) => onChange({ ...values, id: event.target.value })}
              placeholder={msg.formEndpointIdPlaceholder}
              disabled={submitting}
              autoComplete="off"
            />
          </FormField>

          <FormField
            label={msg.formAppIdLabel}
            required
            htmlFor={`${idPrefix}-appid`}
          >
            <Input
              id={`${idPrefix}-appid`}
              value={values.appid}
              onChange={(event) => onChange({ ...values, appid: event.target.value })}
              placeholder={msg.formAppIdPlaceholder}
              disabled={submitting}
              autoComplete="off"
            />
          </FormField>
        </Grid>

        <FormField
          label={msg.formSecretLabel}
          required={requiresSecretForSubmit}
          hint={mode !== 'add' && (secretConfigured || mode === 'replace') ? msg.formSecretEditPlaceholder : undefined}
          htmlFor={`${idPrefix}-secret`}
        >
          <Input
            id={`${idPrefix}-secret`}
            type="password"
            value={values.secret}
            onChange={(event) => onChange({ ...values, secret: event.target.value })}
            placeholder={
              mode !== 'add'
                ? (locale === 'en' ? 'Leave blank to keep saved secret' : '留空则沿用已保存密钥')
                : msg.formSecretPlaceholder
            }
            disabled={submitting}
            autoComplete="new-password"
          />
        </FormField>

        <Grid min="14rem">
          <FormField label={msg.formModeLabel} htmlFor={`${idPrefix}-mode`}>
            <SelectField
              id={`${idPrefix}-mode`}
              value={values.mode}
              onValueChange={(next) => onChange({ ...values, mode: next as QqConnectionMode })}
              options={[
                { value: 'websocket', label: msg.modeWebsocket },
                { value: 'webhook', label: msg.modeWebhook },
                { value: 'middleware', label: msg.modeMiddleware },
              ]}
            />
          </FormField>

          <FormField label={msg.formBotKindLabel} htmlFor={`${idPrefix}-kind`}>
            <SelectField
              id={`${idPrefix}-kind`}
              value={values.botKind}
              onValueChange={handleKindChange}
              options={[
                { value: 'public', label: msg.kindPublicLabel },
                { value: 'private', label: msg.kindPrivateLabel },
              ]}
            />
          </FormField>
        </Grid>

        {(values.mode === 'webhook' || values.mode === 'middleware') ? (
          <ContentStack gap="tight" className="rounded-sub bg-sunken p-4">
            <FormField label={msg.formWebhookPathLabel} htmlFor={`${idPrefix}-webhook-path`}>
              <Input
                id={`${idPrefix}-webhook-path`}
                value={values.webhookPath}
                onChange={(event) => onChange({ ...values, webhookPath: event.target.value })}
                placeholder="/qq/webhook"
                disabled={submitting}
              />
            </FormField>
            <FormField label={msg.formWebhookPreviewLabel} hint={msg.formWebhookHint}>
              <ContentStack direction="row" gap="tight" align="center" wrap>
                <CodeText className="break-all">{webhookPreview}</CodeText>
                <Button
                  type="button"
                  variant="white"
                  size="sm"
                  onClick={() => void handleCopyWebhook()}
                  disabled={submitting}
                  className="console-touch"
                >
                  {copiedUrl ? <IconCheck /> : <IconCopy />}
                  {copiedUrl ? msg.formCopiedUrl : msg.formCopyUrl}
                </Button>
              </ContentStack>
            </FormField>
          </ContentStack>
        ) : null}

        <FormField label={msg.formIntentsLabel}>
          <ContentStack gap="tight">
            <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => onChange({ ...values, intents: [...presetsForQqKind(values.botKind)] })}
                disabled={submitting}
                className="console-touch"
              >
                {msg.formIntentsPresetSync}
              </Button>
            </ContentStack>
            <Grid min="15rem">
              {ALL_QQ_INTENTS.map((item) => {
                const selected = values.intents.includes(item.id);
                return (
                  <Button
                    key={item.id}
                    type="button"
                    variant={selected ? 'secondary' : 'outline'}
                    size="sm"
                    aria-pressed={selected}
                    onClick={() => toggleIntent(item.id)}
                    disabled={submitting}
                    className="justify-start text-left console-touch"
                  >
                    <span className="truncate">{selected ? `✓ ${locale === 'en' ? item.labelEn : item.labelZh}` : (locale === 'en' ? item.labelEn : item.labelZh)}</span>
                  </Button>
                );
              })}
            </Grid>
          </ContentStack>
        </FormField>

        <Grid min="14rem">
          <FormField label={msg.formPrefixModeLabel} htmlFor={`${idPrefix}-prefix-mode`}>
            <SelectField
              id={`${idPrefix}-prefix-mode`}
              value={values.prefixMode}
              onValueChange={(next) => onChange({ ...values, prefixMode: next as QqCommandPrefixMode })}
              options={[
                { value: 'inherit', label: msg.prefixModeInherit },
                { value: 'none', label: msg.prefixModeNone },
                { value: 'custom', label: msg.prefixModeCustom },
              ]}
            />
          </FormField>

          {values.prefixMode === 'custom' ? (
            <FormField label={msg.formPrefixInputLabel} htmlFor={`${idPrefix}-prefix-val`}>
              <Input
                id={`${idPrefix}-prefix-val`}
                value={values.commandPrefix}
                onChange={(event) => onChange({ ...values, commandPrefix: event.target.value })}
                placeholder={msg.formPrefixInputPlaceholder}
                disabled={submitting}
              />
            </FormField>
          ) : (
            <FormField label={msg.formLogLevelLabel} htmlFor={`${idPrefix}-loglevel`}>
              <SelectField
                id={`${idPrefix}-loglevel`}
                value={values.logLevel}
                onValueChange={(next) => onChange({ ...values, logLevel: next as QqSdkLogLevel })}
                options={LOG_LEVEL_OPTIONS.map(item => ({
                  value: item.value,
                  label: locale === 'en' ? item.labelEn : item.labelZh,
                }))}
              />
            </FormField>
          )}
        </Grid>

        {values.prefixMode === 'custom' ? (
          <FormField label={msg.formLogLevelLabel} htmlFor={`${idPrefix}-loglevel`}>
            <SelectField
              id={`${idPrefix}-loglevel`}
              value={values.logLevel}
              onValueChange={(next) => onChange({ ...values, logLevel: next as QqSdkLogLevel })}
              options={LOG_LEVEL_OPTIONS.map(item => ({
                value: item.value,
                label: locale === 'en' ? item.labelEn : item.labelZh,
              }))}
            />
          </FormField>
        ) : null}

        <ContentStack direction="row" gap="stack" align="center" justify="between" className="rounded-sub bg-sunken p-3">
          <ContentStack gap="tight" className="min-w-0">
            <span className="text-sm font-medium text-foreground">{msg.formSandboxLabel}</span>
            <span className="text-xs text-muted-foreground">{msg.formSandboxDesc}</span>
          </ContentStack>
          <Switch
            id={`${idPrefix}-sandbox`}
            aria-label={msg.formSandboxLabel}
            checked={values.sandbox}
            onCheckedChange={(checked) => onChange({ ...values, sandbox: Boolean(checked) })}
            disabled={submitting}
            className="console-touch"
          />
        </ContentStack>

        <Disclosure summary={msg.formAdvancedSummary}>
          <ContentStack gap="stack" className="pt-2">
            <ContentStack direction="row" gap="stack" align="center" justify="between">
              <span className="text-sm font-medium text-foreground">{msg.formStreamingLabel}</span>
              <Switch
                id={`${idPrefix}-streaming`}
                aria-label={msg.formStreamingLabel}
                checked={values.streaming}
                onCheckedChange={(checked) => onChange({ ...values, streaming: Boolean(checked) })}
                disabled={submitting}
                className="console-touch"
              />
            </ContentStack>

            <Grid min="14rem">
              <FormField label={msg.formStreamingIntervalLabel} htmlFor={`${idPrefix}-stream-ms`}>
                <Input
                  id={`${idPrefix}-stream-ms`}
                  value={values.streamingIntervalMs}
                  onChange={(event) => onChange({ ...values, streamingIntervalMs: event.target.value })}
                  placeholder="500"
                  disabled={submitting}
                />
              </FormField>

              <FormField label={msg.formAccessTokenUrlLabel} htmlFor={`${idPrefix}-token-url`}>
                <Input
                  id={`${idPrefix}-token-url`}
                  value={values.accessTokenUrl}
                  onChange={(event) => onChange({ ...values, accessTokenUrl: event.target.value })}
                  placeholder="https://bots.qq.com/app/getAppAccessToken"
                  disabled={submitting}
                />
              </FormField>

              <FormField label={msg.formGatewayUrlLabel} htmlFor={`${idPrefix}-gw-url`}>
                <Input
                  id={`${idPrefix}-gw-url`}
                  value={values.gatewayUrl}
                  onChange={(event) => onChange({ ...values, gatewayUrl: event.target.value })}
                  placeholder="https://api.sgroup.qq.com"
                  disabled={submitting}
                />
              </FormField>

              <FormField label={msg.formProxyPortLabel} htmlFor={`${idPrefix}-proxy-port`}>
                <Input
                  id={`${idPrefix}-proxy-port`}
                  value={values.streamProxyPort}
                  onChange={(event) => onChange({ ...values, streamProxyPort: event.target.value })}
                  placeholder="7890"
                  disabled={submitting}
                />
              </FormField>

              <FormField label={msg.formProxyServerNameLabel} htmlFor={`${idPrefix}-proxy-sni`}>
                <Input
                  id={`${idPrefix}-proxy-sni`}
                  value={values.streamProxyServerName}
                  onChange={(event) => onChange({ ...values, streamProxyServerName: event.target.value })}
                  placeholder="api.sgroup.qq.com"
                  disabled={submitting}
                />
              </FormField>
            </Grid>
          </ContentStack>
        </Disclosure>

        <ContentStack direction="row" gap="tight" justify="end" wrap className="pt-2">
          {onCancel ? (
            <Button type="button" variant="secondary" onClick={onCancel} disabled={submitting} className="console-touch">
              {msg.dialogCancel}
            </Button>
          ) : null}
          <Button type="submit" variant="primary" loading={submitting} disabled={submitting} className="console-touch">
            {effectiveOp === 'replace' && replaceLabel ? replaceLabel : submitLabel}
          </Button>
        </ContentStack>
      </ContentStack>
    </form>
  );
}
