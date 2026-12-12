import { type FormEvent } from 'react';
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
  Switch,
  Textarea,
} from '@zhin.js/console-ui';
import { useLocale } from '@zhin.js/client';
import { DOUYIN_LIVE_WORKBENCH_MESSAGES } from './messages.js';
import { EMPTY_DOUYIN_LIVE_DEFAULTS, extractDouyinWebRid } from './rpc.js';
import type {
  DouyinLiveAccountFormValues,
  DouyinLiveSendMode,
  DouyinLiveWorkbenchDefaults,
} from './types.js';

export interface DouyinLiveAccountFormProps {
  readonly mode: 'add' | 'edit' | 'replace';
  readonly values: DouyinLiveAccountFormValues;
  readonly defaults?: DouyinLiveWorkbenchDefaults;
  readonly onChange: (next: DouyinLiveAccountFormValues) => void;
  readonly onSubmit: (effectiveOp: 'add' | 'update' | 'replace') => void | Promise<void>;
  readonly onCancel?: () => void;
  readonly submitting: boolean;
  readonly error: string | null;
  readonly originalId?: string;
  readonly submitLabel: string;
  readonly replaceLabel?: string;
  readonly idPrefix: string;
  readonly localeOverride?: 'zh-CN' | 'en';
}

type DouyinMessages =
  | typeof DOUYIN_LIVE_WORKBENCH_MESSAGES['zh-CN']
  | typeof DOUYIN_LIVE_WORKBENCH_MESSAGES['en'];

export function validateDouyinLiveForm(
  values: DouyinLiveAccountFormValues,
  msg: DouyinMessages,
  defaults: DouyinLiveWorkbenchDefaults = EMPTY_DOUYIN_LIVE_DEFAULTS,
): string | null {
  const trimmedId = values.id.trim();
  const cleanedRoom = extractDouyinWebRid(values.roomId);
  const signer = values.signerUrl.trim();
  const lenNum = Number(values.maxLength.trim() || String(defaults.maxLength));
  const chunksNum = Number(values.maxChunks.trim() || String(defaults.maxChunks));
  const intervalNum = Number(values.minSendIntervalSec.trim() || String(defaults.minSendIntervalSec));

  if (!trimmedId) return msg.validationIdRequired;
  if (!/^[1-9]\d*$/u.test(cleanedRoom)) return msg.validationRoomIdRequired;
  if (signer && !/^https?:\/\//iu.test(signer)) return msg.validationSignerUrlInvalid;
  if (!Number.isFinite(lenNum) || lenNum < 10 || lenNum > 100) return msg.validationMaxLengthRange;
  if (!Number.isFinite(chunksNum) || chunksNum < 1 || chunksNum > 5) return msg.validationMaxChunksRange;
  if (!Number.isFinite(intervalNum) || intervalNum < 2 || intervalNum > 3600) {
    return msg.validationMinIntervalRange;
  }
  return null;
}

export function DouyinLiveAccountForm({
  mode,
  values,
  defaults = EMPTY_DOUYIN_LIVE_DEFAULTS,
  onChange,
  onSubmit,
  onCancel,
  submitting,
  error,
  originalId,
  submitLabel,
  replaceLabel,
  idPrefix,
  localeOverride,
}: DouyinLiveAccountFormProps) {
  const { locale: clientLocale } = useLocale();
  const locale = localeOverride ?? (clientLocale === 'en' ? 'en' : 'zh-CN');
  const msg = DOUYIN_LIVE_WORKBENCH_MESSAGES[locale];

  const isEdit = mode === 'edit';
  const idChanged = Boolean(originalId && values.id.trim() !== originalId);
  const cookieProvided = values.cookie.trim().length > 0;
  const needsReplace = mode === 'replace' || (isEdit && (idChanged || cookieProvided));
  const effectiveOp: 'add' | 'update' | 'replace' =
    mode === 'add' ? 'add' : needsReplace ? 'replace' : 'update';

  const normalizedRid = extractDouyinWebRid(values.roomId);
  const ridExtracted = normalizedRid !== values.roomId.trim() && /^[1-9]\d*$/u.test(normalizedRid);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void onSubmit(effectiveOp);
  };

  return (
    <form onSubmit={handleSubmit}>
      <ContentStack gap="stack">
        {error ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        {isEdit && needsReplace ? (
          <Alert variant="warning">
            <AlertDescription>{msg.replaceNotice}</AlertDescription>
          </Alert>
        ) : null}

        {values.sendMode === 'direct' ? (
          <Alert variant="warning">
            <AlertDescription>{msg.directReservedWarn}</AlertDescription>
          </Alert>
        ) : null}

        <Grid min="15rem">
          <FormField label={msg.fieldIdLabel} htmlFor={`${idPrefix}-id`} required>
            <Input
              id={`${idPrefix}-id`}
              value={values.id}
              disabled={submitting}
              placeholder={msg.fieldIdPlaceholder}
              onChange={(event) => onChange({ ...values, id: event.target.value })}
            />
          </FormField>

          <FormField
            label={msg.fieldRoomIdLabel}
            htmlFor={`${idPrefix}-room`}
            required
            hint={
              ridExtracted
                ? msg.roomIdExtractedHint.replace('{id}', normalizedRid)
                : msg.fieldRoomIdHint
            }
          >
            <Input
              id={`${idPrefix}-room`}
              value={values.roomId}
              disabled={submitting}
              placeholder={msg.fieldRoomIdPlaceholder}
              onChange={(event) => onChange({ ...values, roomId: event.target.value })}
            />
          </FormField>
        </Grid>

        <Grid min="15rem">
          <FormField label={msg.fieldSendModeLabel} htmlFor={`${idPrefix}-send-mode`}>
            <SelectField
              id={`${idPrefix}-send-mode`}
              value={values.sendMode}
              disabled={submitting}
              onValueChange={(next) =>
                onChange({ ...values, sendMode: next === 'direct' ? 'direct' : ('off' as DouyinLiveSendMode) })
              }
              options={[
                { value: 'off', label: msg.sendModeOff },
                { value: 'direct', label: msg.sendModeDirect },
              ]}
            />
          </FormField>

          <FormField label={msg.fieldPrefixLabel} htmlFor={`${idPrefix}-prefix`}>
            <Input
              id={`${idPrefix}-prefix`}
              value={values.commandPrefix}
              disabled={submitting}
              placeholder={msg.fieldPrefixPlaceholder}
              onChange={(event) => onChange({ ...values, commandPrefix: event.target.value })}
            />
          </FormField>
        </Grid>

        <FormField
          label={msg.fieldCookieLabel}
          htmlFor={`${idPrefix}-cookie`}
          hint={msg.fieldCookieHint}
        >
          <Textarea
            id={`${idPrefix}-cookie`}
            rows={3}
            value={values.cookie}
            disabled={submitting}
            placeholder={
              mode === 'add' ? msg.fieldCookiePlaceholderAdd : msg.fieldCookiePlaceholderEdit
            }
            onChange={(event) => onChange({ ...values, cookie: event.target.value })}
          />
        </FormField>

        <FormField
          label={msg.fieldSignerUrlLabel}
          htmlFor={`${idPrefix}-signer`}
          hint={msg.fieldSignerUrlHint}
        >
          <Input
            id={`${idPrefix}-signer`}
            value={values.signerUrl}
            disabled={submitting}
            placeholder={msg.fieldSignerUrlPlaceholder}
            onChange={(event) => onChange({ ...values, signerUrl: event.target.value })}
          />
        </FormField>

        <Disclosure summary={msg.fieldWindowSection}>
          <Grid min="12rem">
            <FormField label={msg.fieldMaxLengthLabel} htmlFor={`${idPrefix}-max-len`}>
              <Input
                id={`${idPrefix}-max-len`}
                value={values.maxLength}
                disabled={submitting}
                placeholder={String(defaults.maxLength)}
                onChange={(event) => onChange({ ...values, maxLength: event.target.value })}
              />
            </FormField>

            <FormField label={msg.fieldMaxChunksLabel} htmlFor={`${idPrefix}-max-chunks`}>
              <Input
                id={`${idPrefix}-max-chunks`}
                value={values.maxChunks}
                disabled={submitting}
                placeholder={String(defaults.maxChunks)}
                onChange={(event) => onChange({ ...values, maxChunks: event.target.value })}
              />
            </FormField>

            <FormField label={msg.fieldMinIntervalLabel} htmlFor={`${idPrefix}-min-interval`}>
              <Input
                id={`${idPrefix}-min-interval`}
                value={values.minSendIntervalSec}
                disabled={submitting}
                placeholder={String(defaults.minSendIntervalSec)}
                onChange={(event) =>
                  onChange({ ...values, minSendIntervalSec: event.target.value })
                }
              />
            </FormField>
          </Grid>
        </Disclosure>

        {mode === 'add' ? (
          <ContentStack
            direction="row"
            gap="stack"
            align="center"
            justify="between"
            className="rounded-sub bg-sunken p-3"
          >
            <span className="text-sm font-medium text-foreground">{msg.fieldStartAfterAddLabel}</span>
            <Switch
              id={`${idPrefix}-start-after-add`}
              checked={values.startAfterAdd}
              disabled={submitting}
              aria-label={msg.fieldStartAfterAddLabel}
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
              {msg.formCancelBtn}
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
