import { useState, type FormEvent } from 'react';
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
import { CookieIcon, WandIcon } from './icons.js';
import { BILIBILI_LIVE_WORKBENCH_MESSAGES } from './messages.js';
import {
  EMPTY_BILIBILI_LIVE_DEFAULTS,
  extractBilibiliCookieParts,
  extractRoomIdInput,
} from './rpc.js';
import type {
  BilibiliLiveAccountFormValues,
  BilibiliLiveSendMode,
  BilibiliLiveWorkbenchDefaults,
} from './types.js';

export interface BilibiliLiveAccountFormProps {
  readonly mode: 'add' | 'edit' | 'replace';
  readonly values: BilibiliLiveAccountFormValues;
  readonly defaults?: BilibiliLiveWorkbenchDefaults;
  readonly onChange: (next: BilibiliLiveAccountFormValues) => void;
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

type BilibiliMessages =
  | typeof BILIBILI_LIVE_WORKBENCH_MESSAGES['zh-CN']
  | typeof BILIBILI_LIVE_WORKBENCH_MESSAGES['en'];

export function validateBilibiliLiveForm(
  values: BilibiliLiveAccountFormValues,
  msg: BilibiliMessages,
  defaults: BilibiliLiveWorkbenchDefaults = EMPTY_BILIBILI_LIVE_DEFAULTS,
): string | null {
  const trimmedId = values.id.trim();
  const cleanedRoom = extractRoomIdInput(values.roomId);
  const lenNum = Number(values.maxLength.trim() || String(defaults.maxLength));
  const chunksNum = Number(values.maxChunks.trim() || String(defaults.maxChunks));
  const intervalNum = Number(values.minSendIntervalSec.trim() || String(defaults.minSendIntervalSec));

  if (!trimmedId) return msg.validationIdRequired;
  if (!/^[1-9]\d*$/u.test(cleanedRoom)) return msg.validationRoomIdRequired;
  if (!Number.isFinite(lenNum) || lenNum < 10 || lenNum > 100) return msg.validationMaxLengthRange;
  if (!Number.isFinite(chunksNum) || chunksNum < 1 || chunksNum > 5) return msg.validationMaxChunksRange;
  if (!Number.isFinite(intervalNum) || intervalNum < 2 || intervalNum > 3600) {
    return msg.validationMinIntervalRange;
  }
  return null;
}

export function BilibiliLiveAccountForm({
  mode,
  values,
  defaults = EMPTY_BILIBILI_LIVE_DEFAULTS,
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
}: BilibiliLiveAccountFormProps) {
  const { locale: detectedLocale } = useLocale();
  const locale = localeOverride ?? detectedLocale;
  const msg = BILIBILI_LIVE_WORKBENCH_MESSAGES[locale];

  const [rawCookieInput, setRawCookieInput] = useState('');
  const [cookieHint, setCookieHint] = useState<string | null>(null);
  const [extractError, setExtractError] = useState<string | null>(null);

  const identityChanged = mode === 'edit' && originalId !== undefined && values.id.trim() !== originalId;
  const effectiveOp: 'add' | 'update' | 'replace' = mode === 'add'
    ? 'add'
    : mode === 'replace' || identityChanged
      ? 'replace'
      : 'update';

  const normalizedRoom = extractRoomIdInput(values.roomId);
  const roomExtracted = normalizedRoom !== values.roomId.trim() && /^[1-9]\d*$/u.test(normalizedRoom);
  const displayError = error ?? extractError;

  const handleExtractCookie = () => {
    const parts = extractBilibiliCookieParts(rawCookieInput);
    const found: string[] = [];
    const next = { ...values };
    if (parts.sessdata) {
      next.sessdata = parts.sessdata;
      found.push('SESSDATA');
    }
    if (parts.biliJct) {
      next.biliJct = parts.biliJct;
      found.push('bili_jct');
    }
    if (parts.buvid3) {
      next.buvid3 = parts.buvid3;
      found.push('buvid3');
    }
    if (found.length === 0) {
      setExtractError(msg.formCookieExtractNone);
      setCookieHint(null);
      return;
    }
    setExtractError(null);
    setCookieHint(msg.formCookieExtractOk.replace('{fields}', found.join(', ')));
    onChange(next);
  };

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setExtractError(null);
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
            label={msg.formRoomIdLabel}
            required
            hint={roomExtracted ? msg.formRoomExtractedHint.replace('{room}', normalizedRoom) : undefined}
            htmlFor={`${idPrefix}-room`}
          >
            <Input
              id={`${idPrefix}-room`}
              value={values.roomId}
              onChange={(event) => onChange({ ...values, roomId: event.target.value })}
              placeholder={msg.formRoomIdPlaceholder}
              disabled={submitting}
              autoComplete="off"
            />
          </FormField>

          <FormField label={msg.formSendModeLabel} htmlFor={`${idPrefix}-send-mode`}>
            <SelectField
              id={`${idPrefix}-send-mode`}
              value={values.sendMode}
              disabled={submitting}
              onValueChange={(next) => {
                if (next === 'direct' || next === 'off') {
                  onChange({ ...values, sendMode: next as BilibiliLiveSendMode });
                }
              }}
              options={[
                { value: 'direct', label: msg.sendModeDirect },
                { value: 'off', label: msg.sendModeOff },
              ]}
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

        <Disclosure
          summary={(
            <span className="inline-flex items-center gap-2">
              <CookieIcon />
              <span>{msg.formCookieExtractSummary}</span>
            </span>
          )}
          description={msg.formCookieExtractDesc}
        >
          <ContentStack gap="tight">
            <Textarea
              rows={3}
              value={rawCookieInput}
              disabled={submitting}
              placeholder="SESSDATA=...; bili_jct=...; buvid3=..."
              onChange={(event) => setRawCookieInput(event.target.value)}
            />
            <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
              <span className="text-sm text-muted-foreground">{cookieHint ?? ''}</span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={submitting}
                onClick={handleExtractCookie}
                className="console-touch"
              >
                <WandIcon />
                {msg.formCookieExtractBtn}
              </Button>
            </ContentStack>
          </ContentStack>
        </Disclosure>

        <Grid min="14rem">
          <FormField label={msg.formSessdataLabel} htmlFor={`${idPrefix}-sessdata`}>
            <Input
              id={`${idPrefix}-sessdata`}
              type="password"
              autoComplete="new-password"
              value={values.sessdata}
              disabled={submitting}
              placeholder={mode !== 'add' ? msg.formCookieEditPlaceholder : msg.formSessdataPlaceholder}
              onChange={(event) => onChange({ ...values, sessdata: event.target.value })}
            />
          </FormField>

          <FormField label={msg.formBiliJctLabel} htmlFor={`${idPrefix}-jct`}>
            <Input
              id={`${idPrefix}-jct`}
              type="password"
              autoComplete="new-password"
              value={values.biliJct}
              disabled={submitting}
              placeholder={mode !== 'add' ? msg.formCookieEditPlaceholder : msg.formBiliJctPlaceholder}
              onChange={(event) => onChange({ ...values, biliJct: event.target.value })}
            />
          </FormField>
        </Grid>

        <FormField label={msg.formBuvid3Label} htmlFor={`${idPrefix}-buvid3`}>
          <Input
            id={`${idPrefix}-buvid3`}
            type="password"
            autoComplete="new-password"
            value={values.buvid3}
            disabled={submitting}
            placeholder={mode !== 'add' ? msg.formCookieEditPlaceholder : msg.formBuvid3Placeholder}
            onChange={(event) => onChange({ ...values, buvid3: event.target.value })}
          />
        </FormField>

        <Grid min="10rem">
          <FormField label={msg.formMaxLengthLabel} htmlFor={`${idPrefix}-max-length`}>
            <Input
              id={`${idPrefix}-max-length`}
              type="number"
              value={values.maxLength}
              disabled={submitting}
              placeholder={String(defaults.maxLength)}
              onChange={(event) => onChange({ ...values, maxLength: event.target.value })}
            />
          </FormField>

          <FormField label={msg.formMaxChunksLabel} htmlFor={`${idPrefix}-max-chunks`}>
            <Input
              id={`${idPrefix}-max-chunks`}
              type="number"
              value={values.maxChunks}
              disabled={submitting}
              placeholder={String(defaults.maxChunks)}
              onChange={(event) => onChange({ ...values, maxChunks: event.target.value })}
            />
          </FormField>

          <FormField label={msg.formMinIntervalLabel} htmlFor={`${idPrefix}-min-interval`}>
            <Input
              id={`${idPrefix}-min-interval`}
              type="number"
              value={values.minSendIntervalSec}
              disabled={submitting}
              placeholder={String(defaults.minSendIntervalSec)}
              onChange={(event) => onChange({ ...values, minSendIntervalSec: event.target.value })}
            />
          </FormField>
        </Grid>

        <Disclosure summary={msg.formAdvancedSummary}>
          <Grid min="14rem">
            <FormField label={msg.formApiBaseLabel} htmlFor={`${idPrefix}-api-base`}>
              <Input
                id={`${idPrefix}-api-base`}
                value={values.apiBaseUrl}
                disabled={submitting}
                placeholder={defaults.apiBaseUrl}
                onChange={(event) => onChange({ ...values, apiBaseUrl: event.target.value })}
              />
            </FormField>

            <FormField label={msg.formLiveApiBaseLabel} htmlFor={`${idPrefix}-live-base`}>
              <Input
                id={`${idPrefix}-live-base`}
                value={values.liveApiBaseUrl}
                disabled={submitting}
                placeholder={defaults.liveApiBaseUrl}
                onChange={(event) => onChange({ ...values, liveApiBaseUrl: event.target.value })}
              />
            </FormField>
          </Grid>
        </Disclosure>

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
