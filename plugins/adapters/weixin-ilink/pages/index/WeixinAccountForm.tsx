import { useId, type FormEvent } from 'react';
import {
  Alert,
  AlertDescription,
  Button,
  ContentStack,
  Disclosure,
  FormField,
  Grid,
  Input,
  SelectField,
  WorkbenchDrawer,
} from '@zhin.js/console-ui';
import { useLocale } from '@zhin.js/client';
import { WEIXIN_WORKBENCH_MESSAGES } from './messages.js';
import type {
  WeixinAccountFormValues,
  WeixinCommandPrefixMode,
  WeixinIlinkSdkLogLevel,
} from './types.js';

export interface WeixinAccountFormProps {
  readonly open: boolean;
  readonly mode: 'add' | 'edit' | 'replace';
  readonly values: WeixinAccountFormValues;
  readonly onChange: (next: WeixinAccountFormValues) => void;
  readonly onSubmit: (effectiveMode: 'add' | 'update' | 'replace') => void | Promise<void>;
  readonly onOpenChange: (open: boolean) => void;
  readonly submitting: boolean;
  readonly error: string | null;
  readonly originalId?: string;
  readonly originalBaseUrl?: string;
  readonly tokenConfigured?: boolean;
  readonly idPrefix: string;
}

const LOG_LEVEL_OPTIONS: readonly { readonly value: WeixinIlinkSdkLogLevel; readonly labelZh: string; readonly labelEn: string }[] = [
  { value: 'warn', labelZh: '警告 (warn，默认)', labelEn: 'Warn (default)' },
  { value: 'info', labelZh: '信息 (info)', labelEn: 'Info (info)' },
  { value: 'debug', labelZh: '调试 (debug)', labelEn: 'Debug (debug)' },
  { value: 'error', labelZh: '错误 (error)', labelEn: 'Error (error)' },
  { value: 'off', labelZh: '关闭 (off)', labelEn: 'Off (off)' },
];

export function validateWeixinForm(
  values: WeixinAccountFormValues,
  formMode: 'add' | 'edit' | 'replace',
  msg: typeof WEIXIN_WORKBENCH_MESSAGES['zh-CN'] | typeof WEIXIN_WORKBENCH_MESSAGES['en'],
): string | null {
  if (!values.id.trim()) return msg.validationIdRequired;
  if ((formMode === 'add' || formMode === 'replace') && !values.botToken.trim()) {
    return msg.validationTokenRequired;
  }
  if (values.prefixMode === 'custom' && !values.commandPrefix.trim()) {
    return msg.validationPrefixEmpty;
  }
  if (values.longPollTimeoutMs.trim()) {
    const num = Number(values.longPollTimeoutMs.trim());
    if (!Number.isFinite(num) || num <= 0) {
      return msg.validationTimeoutInvalid;
    }
  }
  return null;
}

export function WeixinAccountForm({
  open,
  mode,
  values,
  onChange,
  onSubmit,
  onOpenChange,
  submitting,
  error,
  originalId,
  originalBaseUrl,
  tokenConfigured,
  idPrefix,
}: WeixinAccountFormProps) {
  const { locale } = useLocale();
  const msg = WEIXIN_WORKBENCH_MESSAGES[locale];
  const formId = useId();

  const normalizedOriginalBase = (originalBaseUrl ?? 'https://ilinkai.weixin.qq.com').trim();
  const normalizedCurrentBase = values.baseUrl.trim() || 'https://ilinkai.weixin.qq.com';
  const identityChanged = mode === 'edit' && (
    (originalId !== undefined && values.id.trim() !== originalId)
    || normalizedCurrentBase !== normalizedOriginalBase
    || values.botToken.trim().length > 0
  );
  const effectiveOp: 'add' | 'update' | 'replace' = mode === 'add'
    ? 'add'
    : mode === 'replace' || identityChanged
      ? 'replace'
      : 'update';
  const requiresToken = effectiveOp === 'add' || effectiveOp === 'replace';

  const title = mode === 'add'
    ? msg.drawerAddTitle
    : effectiveOp === 'replace'
      ? msg.drawerReplaceTitle.replace('{id}', originalId ?? values.id)
      : msg.drawerEditTitle.replace('{id}', originalId ?? values.id);

  const description = mode === 'add'
    ? msg.drawerAddDesc
    : effectiveOp === 'replace'
      ? msg.drawerReplaceDesc
      : msg.drawerEditDesc;

  const submitLabel = submitting
    ? msg.drawerSaving
    : effectiveOp === 'add'
      ? msg.drawerSaveAdd
      : effectiveOp === 'replace'
        ? msg.drawerSaveReplace
        : msg.drawerSaveUpdate;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void onSubmit(effectiveOp);
  };

  return (
    <WorkbenchDrawer
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && submitting) return;
        onOpenChange(nextOpen);
      }}
      size="wide"
      title={title}
      description={description}
      footer={
        <>
          <Button
            type="button"
            variant="ghost"
            disabled={submitting}
            onClick={() => onOpenChange(false)}
          >
            {msg.dialogCancel}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            disabled={submitting}
            aria-busy={submitting || undefined}
          >
            {submitLabel}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit}>
        <ContentStack gap="stack">
          {error ? (
            <Alert variant="destructive">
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
              <AlertDescription>{msg.manualNotice}</AlertDescription>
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
              label={msg.formLogLevelLabel}
              htmlFor={`${idPrefix}-loglevel`}
            >
              <SelectField
                id={`${idPrefix}-loglevel`}
                value={values.logLevel}
                onValueChange={(next) => onChange({ ...values, logLevel: next as WeixinIlinkSdkLogLevel })}
                options={LOG_LEVEL_OPTIONS.map(opt => ({
                  value: opt.value,
                  label: locale === 'en' ? opt.labelEn : opt.labelZh,
                }))}
              />
            </FormField>
          </Grid>

          <FormField
            label={msg.formBotTokenLabel}
            required={requiresToken}
            hint={mode === 'edit' && tokenConfigured ? msg.formBotTokenEditPlaceholder : undefined}
            htmlFor={`${idPrefix}-token`}
          >
            <Input
              id={`${idPrefix}-token`}
              type="password"
              value={values.botToken}
              onChange={(event) => onChange({ ...values, botToken: event.target.value })}
              placeholder={mode === 'edit' && tokenConfigured ? '••••••' : msg.formBotTokenPlaceholder}
              disabled={submitting}
              autoComplete="new-password"
            />
          </FormField>

          <Grid min="14rem">
            <FormField label={msg.formPrefixModeLabel} htmlFor={`${idPrefix}-prefix-mode`}>
              <SelectField
                id={`${idPrefix}-prefix-mode`}
                value={values.prefixMode}
                onValueChange={(next) => onChange({ ...values, prefixMode: next as WeixinCommandPrefixMode })}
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
            ) : null}
          </Grid>

          <Disclosure summary={msg.formAdvancedSummary}>
            <Grid min="14rem">
              <FormField label={msg.formBotAgentLabel} htmlFor={`${idPrefix}-agent`}>
                <Input
                  id={`${idPrefix}-agent`}
                  value={values.botAgent}
                  onChange={(event) => onChange({ ...values, botAgent: event.target.value })}
                  placeholder="clawbot"
                  disabled={submitting}
                />
              </FormField>

              <FormField label={msg.formPollTimeoutLabel} htmlFor={`${idPrefix}-timeout`}>
                <Input
                  id={`${idPrefix}-timeout`}
                  value={values.longPollTimeoutMs}
                  onChange={(event) => onChange({ ...values, longPollTimeoutMs: event.target.value })}
                  placeholder="35000"
                  disabled={submitting}
                />
              </FormField>

              <FormField label={msg.formBaseUrlLabel} htmlFor={`${idPrefix}-base-url`}>
                <Input
                  id={`${idPrefix}-base-url`}
                  value={values.baseUrl}
                  onChange={(event) => onChange({ ...values, baseUrl: event.target.value })}
                  placeholder="https://ilinkai.weixin.qq.com"
                  disabled={submitting}
                />
              </FormField>

              <FormField label={msg.formCdnBaseUrlLabel} htmlFor={`${idPrefix}-cdn-url`}>
                <Input
                  id={`${idPrefix}-cdn-url`}
                  value={values.cdnBaseUrl}
                  onChange={(event) => onChange({ ...values, cdnBaseUrl: event.target.value })}
                  placeholder="https://novac2c.cdn.weixin.qq.com/c2c"
                  disabled={submitting}
                />
              </FormField>
            </Grid>
          </Disclosure>
        </ContentStack>
      </form>
    </WorkbenchDrawer>
  );
}
