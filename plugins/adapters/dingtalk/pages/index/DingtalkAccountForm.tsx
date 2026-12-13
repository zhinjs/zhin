import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import type { AdapterConsoleFieldView, AdapterConsoleStatus } from '@zhin.js/client';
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
  Switch,
} from '@zhin.js/console-ui';
import { IconCheck, IconCopy } from './icons.js';
import type { DingtalkWorkbenchMessages } from './messages.js';
import type { DingtalkFormValues } from './types.js';
import {
  DEFAULT_API_BASE_URL,
  DEFAULT_WEBHOOK_PATH,
  buildWebhookUrl,
  defaultPreviewOrigin,
  fieldText,
} from './workbench.js';

export interface DingtalkEditorSubmitPayload {
  readonly kind: 'add' | 'update' | 'replace';
  readonly instanceId?: string;
  readonly id: string;
  readonly values: Record<string, string>;
  readonly autoStart?: boolean;
}

export interface DingtalkAccountFormProps {
  readonly mode: 'add' | 'edit';
  readonly values: DingtalkFormValues;
  readonly initialValues?: Readonly<Record<string, string>>;
  readonly originalId?: string;
  readonly instanceId?: string;
  readonly status: AdapterConsoleStatus;
  readonly locale: 'zh-CN' | 'en';
  readonly msg: DingtalkWorkbenchMessages;
  readonly submitting: boolean;
  readonly error: string | null;
  readonly onChange: (next: DingtalkFormValues) => void;
  readonly onSubmit: (payload: DingtalkEditorSubmitPayload) => Promise<void>;
  readonly onCancel?: () => void;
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

export function validateDingtalkForm(
  values: DingtalkFormValues,
  targetKind: 'add' | 'update' | 'replace',
  msg: DingtalkWorkbenchMessages,
): string | null {
  if (!values.id.trim()) return msg.valIdRequired;
  const appKeyTrimmed = values.appKey.trim();
  const appSecretTrimmed = values.appSecret.trim();
  if (targetKind === 'add' || targetKind === 'replace') {
    if (!appKeyTrimmed || appKeyTrimmed === '••••••') return msg.valAppKeyRequired;
    if (!appSecretTrimmed || appSecretTrimmed === '••••••') return msg.valAppSecretRequired;
  }
  const apiBaseUrlTrimmed = values.apiBaseUrl.trim();
  if (apiBaseUrlTrimmed && !/^https?:\/\//iu.test(apiBaseUrlTrimmed)) {
    return msg.valApiBaseUrl;
  }
  const btnCountRaw = values.cardButtonCount.trim();
  if (btnCountRaw) {
    const btnCount = Number(btnCountRaw);
    if (!Number.isInteger(btnCount) || btnCount < 1 || btnCount > 5) {
      return msg.valButtonCountRange;
    }
  }
  return null;
}

export function DingtalkAccountForm({
  mode,
  values,
  initialValues = {},
  originalId = '',
  instanceId,
  status,
  locale,
  msg,
  submitting,
  error,
  onChange,
  onSubmit,
  onCancel,
}: DingtalkAccountFormProps) {
  const baseId = useId();
  const [touchedCommandPrefix, setTouchedCommandPrefix] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  useEffect(() => {
    setTouchedCommandPrefix(false);
    setCopiedUrl(false);
  }, [mode, originalId]);

  const fieldMap = useMemo(() => {
    const map = new Map<string, AdapterConsoleFieldView>();
    for (const f of status.fields ?? []) {
      map.set(f.key, f);
    }
    return map;
  }, [status.fields]);

  const isEdit = mode === 'edit';
  const trimmedId = values.id.trim();

  const identityChanged = useMemo(() => {
    if (!isEdit) return false;
    if (trimmedId !== '' && trimmedId !== originalId) return true;
    const appKeyVal = values.appKey.trim();
    const initAppKey = initialValues.appKey ?? '';
    if (appKeyVal !== '' && appKeyVal !== initAppKey) return true;
    const robotVal = values.robotCode.trim();
    const initRobot = initialValues.robotCode ?? '';
    if (robotVal !== '' && robotVal !== initRobot) return true;
    if (initRobot !== '' && robotVal === '') return true;
    return false;
  }, [initialValues.appKey, initialValues.robotCode, isEdit, originalId, trimmedId, values.appKey, values.robotCode]);

  const targetKind: DingtalkEditorSubmitPayload['kind'] = !isEdit
    ? 'add'
    : identityChanged
      ? 'replace'
      : 'update';

  const webhookPreview = buildWebhookUrl(
    defaultPreviewOrigin(),
    values.webhookPath || DEFAULT_WEBHOOK_PATH,
  );

  const handleCopyWebhook = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(webhookPreview);
        setCopiedUrl(true);
        setTimeout(() => setCopiedUrl(false), 1800);
      }
    } catch {
      setCopiedUrl(false);
    }
  };

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;

    const submitValues: Record<string, string> = {};
    const keysToProcess = targetKind === 'update'
      ? [...MUTABLE_FIELDS]
      : [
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

    const recordValues: Record<string, string> = {
      appKey: values.appKey,
      appSecret: values.appSecret,
      robotCode: values.robotCode,
      mode: values.mode,
      webhookPath: values.webhookPath,
      apiBaseUrl: values.apiBaseUrl,
      cardTemplateId: values.cardTemplateId,
      cardButtonCount: values.cardButtonCount,
      commandPrefix: values.commandPrefix,
    };

    for (const key of keysToProcess) {
      const field = fieldMap.get(key);
      const rawVal = recordValues[key] ?? '';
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
          targetKind === 'update'
          && Object.hasOwn(initialValues, key)
          && initialValues[key] !== ''
        ) {
          submitValues[key] = '';
        }
        continue;
      }

      submitValues[key] = cleaned;
    }

    void onSubmit({
      kind: targetKind,
      ...(isEdit && instanceId ? { instanceId } : {}),
      id: trimmedId,
      values: submitValues,
      ...(targetKind === 'add' ? { autoStart: values.autoStart } : {}),
    });
  };

  const renderFieldLabel = (key: string, fallback: string) =>
    fieldText(fieldMap.get(key), locale, 'label') || fallback;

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
            <AlertDescription>{msg.identityChangedWarn}</AlertDescription>
          </Alert>
        ) : null}

        <Grid min="14rem">
          <FormField label={msg.formIdLabel} hint={msg.formIdHint} required htmlFor={`${baseId}-id`}>
            <Input
              id={`${baseId}-id`}
              value={values.id}
              placeholder={msg.formIdPlaceholder}
              disabled={submitting || (isEdit && status.runtime?.canReplace === false)}
              onChange={(event) => onChange({ ...values, id: event.target.value })}
              autoComplete="off"
            />
          </FormField>

          <FormField label={renderFieldLabel('mode', msg.formModeLabel)}>
            <Segmented
              aria-label={renderFieldLabel('mode', msg.formModeLabel)}
              value={values.mode}
              onValueChange={(next) => onChange({ ...values, mode: next === 'webhook' ? 'webhook' : 'stream' })}
              options={[
                { value: 'stream', label: msg.pipelineModeStream },
                { value: 'webhook', label: msg.pipelineModeWebhook },
              ]}
            />
          </FormField>
        </Grid>

        <Grid min="14rem">
          <FormField
            label={renderFieldLabel('appKey', msg.formAppKeyLabel)}
            required={!isEdit}
            hint={isEdit ? msg.formEditIdentityHint : fieldText(fieldMap.get('appKey'), locale, 'description')}
            htmlFor={`${baseId}-appKey`}
          >
            <Input
              id={`${baseId}-appKey`}
              value={values.appKey}
              placeholder={isEdit ? '••••••' : msg.formAppKeyPlaceholder}
              disabled={submitting || (isEdit && status.runtime?.canReplace === false)}
              onChange={(event) => onChange({ ...values, appKey: event.target.value })}
              autoComplete="off"
            />
          </FormField>

          <FormField
            label={renderFieldLabel('appSecret', msg.formAppSecretLabel)}
            required={!isEdit}
            hint={isEdit ? msg.formEditSecretHint : fieldText(fieldMap.get('appSecret'), locale, 'description')}
            htmlFor={`${baseId}-appSecret`}
          >
            <Input
              id={`${baseId}-appSecret`}
              type="password"
              value={values.appSecret}
              placeholder={isEdit ? '••••••' : msg.formAppSecretPlaceholder}
              disabled={submitting}
              onChange={(event) => onChange({ ...values, appSecret: event.target.value })}
              autoComplete="new-password"
            />
          </FormField>
        </Grid>

        <Grid min="14rem">
          <FormField
            label={renderFieldLabel('robotCode', msg.formRobotCodeLabel)}
            hint={isEdit ? msg.formEditIdentityHint : fieldText(fieldMap.get('robotCode'), locale, 'description')}
            htmlFor={`${baseId}-robotCode`}
          >
            <Input
              id={`${baseId}-robotCode`}
              value={values.robotCode}
              placeholder={isEdit ? '••••••' : msg.formRobotCodePlaceholder}
              disabled={submitting || (isEdit && status.runtime?.canReplace === false)}
              onChange={(event) => onChange({ ...values, robotCode: event.target.value })}
              autoComplete="off"
            />
          </FormField>

          <FormField
            label={msg.formPrefixLabel}
            hint={msg.formPrefixHint}
            htmlFor={`${baseId}-commandPrefix`}
          >
            <Input
              id={`${baseId}-commandPrefix`}
              value={values.commandPrefix}
              placeholder="/"
              disabled={submitting}
              onChange={(event) => {
                setTouchedCommandPrefix(true);
                onChange({ ...values, commandPrefix: event.target.value });
              }}
            />
          </FormField>
        </Grid>

        {values.mode === 'webhook' ? (
          <ContentStack gap="tight" className="rounded-sub bg-sunken p-4">
            <FormField
              label={renderFieldLabel('webhookPath', msg.formWebhookPathLabel)}
              hint={fieldText(fieldMap.get('webhookPath'), locale, 'description')}
              htmlFor={`${baseId}-webhookPath`}
            >
              <Input
                id={`${baseId}-webhookPath`}
                value={values.webhookPath}
                placeholder={DEFAULT_WEBHOOK_PATH}
                disabled={submitting}
                onChange={(event) => onChange({ ...values, webhookPath: event.target.value })}
              />
            </FormField>
            <FormField label={msg.formWebhookPreviewLabel}>
              <ContentStack direction="row" gap="tight" align="center" wrap>
                <CodeText className="min-w-0 flex-1 break-all">{webhookPreview}</CodeText>
                <Button
                  type="button"
                  variant="white"
                  size="sm"
                  disabled={submitting}
                  onClick={() => void handleCopyWebhook()}
                  className="console-touch"
                >
                  {copiedUrl ? <IconCheck /> : <IconCopy />}
                  {copiedUrl ? msg.pipeCopied : msg.guideCopyUrl}
                </Button>
              </ContentStack>
            </FormField>
          </ContentStack>
        ) : null}

        {!isEdit ? (
          <ContentStack direction="row" gap="stack" align="center" justify="between" className="rounded-sub bg-sunken p-3">
            <label htmlFor={`${baseId}-autostart`} className="text-sm font-medium text-foreground cursor-pointer">
              {msg.formAutoStartLabel}
            </label>
            <Switch
              id={`${baseId}-autostart`}
              aria-label={msg.formAutoStartLabel}
              checked={values.autoStart}
              disabled={submitting}
              onCheckedChange={(checked) => onChange({ ...values, autoStart: Boolean(checked) })}
              className="console-touch"
            />
          </ContentStack>
        ) : null}

        <Disclosure summary={msg.formAdvancedSummary}>
          <ContentStack gap="stack" className="pt-2">
            <Grid min="14rem">
              <FormField
                label={renderFieldLabel('apiBaseUrl', msg.formApiBaseLabel)}
                hint={fieldText(fieldMap.get('apiBaseUrl'), locale, 'description')}
                htmlFor={`${baseId}-apiBaseUrl`}
              >
                <Input
                  id={`${baseId}-apiBaseUrl`}
                  value={values.apiBaseUrl}
                  placeholder={DEFAULT_API_BASE_URL}
                  disabled={submitting}
                  onChange={(event) => onChange({ ...values, apiBaseUrl: event.target.value })}
                />
              </FormField>

              {values.mode === 'webhook' ? null : (
                <FormField
                  label={renderFieldLabel('webhookPath', msg.formWebhookPathLabel)}
                  hint={fieldText(fieldMap.get('webhookPath'), locale, 'description')}
                  htmlFor={`${baseId}-webhookPath-adv`}
                >
                  <Input
                    id={`${baseId}-webhookPath-adv`}
                    value={values.webhookPath}
                    placeholder={DEFAULT_WEBHOOK_PATH}
                    disabled={submitting}
                    onChange={(event) => onChange({ ...values, webhookPath: event.target.value })}
                  />
                </FormField>
              )}

              <FormField
                label={renderFieldLabel('cardTemplateId', msg.formCardTemplateLabel)}
                hint={fieldText(fieldMap.get('cardTemplateId'), locale, 'description')}
                htmlFor={`${baseId}-cardTemplateId`}
              >
                <Input
                  id={`${baseId}-cardTemplateId`}
                  value={values.cardTemplateId}
                  placeholder="xxxxxxxx.schema"
                  disabled={submitting}
                  onChange={(event) => onChange({ ...values, cardTemplateId: event.target.value })}
                />
              </FormField>

              <FormField
                label={renderFieldLabel('cardButtonCount', msg.formCardButtonsLabel)}
                hint={fieldText(fieldMap.get('cardButtonCount'), locale, 'description')}
                htmlFor={`${baseId}-cardButtonCount`}
              >
                <Input
                  id={`${baseId}-cardButtonCount`}
                  type="number"
                  value={values.cardButtonCount}
                  placeholder="2"
                  disabled={submitting}
                  onChange={(event) => onChange({ ...values, cardButtonCount: event.target.value })}
                />
              </FormField>
            </Grid>
          </ContentStack>
        </Disclosure>

        <ContentStack direction="row" gap="tight" justify="end" wrap className="pt-2">
          {onCancel ? (
            <Button
              type="button"
              variant="secondary"
              disabled={submitting}
              onClick={onCancel}
              className="console-touch"
            >
              {msg.cancel}
            </Button>
          ) : null}
          <Button
            type="submit"
            variant="primary"
            loading={submitting}
            disabled={submitting}
            className="console-touch"
          >
            {identityChanged
              ? msg.submitReplace
              : isEdit
                ? msg.submitUpdate
                : values.autoStart
                  ? msg.submitAddAndStart
                  : msg.submitCreate}
          </Button>
        </ContentStack>
      </ContentStack>
    </form>
  );
}
