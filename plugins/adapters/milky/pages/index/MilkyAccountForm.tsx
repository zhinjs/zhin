import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Chip,
  CodeText,
  ContentStack,
  FormField,
  Grid,
  Input,
  SelectField,
} from '@zhin.js/ui';
import { useCurrentLocale, type ConsoleLocale } from '@zhin.js/client';
import {
  IconCheck,
  IconCopy,
  IconEye,
  IconEyeOff,
  IconKeyRound,
  IconMilky,
} from './icons.js';
import { MILKY_WORKBENCH_MESSAGES } from './messages.js';
import {
  MILKY_CONNECTION_MODES,
  buildMilkyApiPreview,
  buildMilkyEventPreview,
  copyTextToClipboard,
  generateMilkyToken,
  isMilkyIdentityReplaced,
  validateAndBuildMilkyPayload,
} from './rpc.js';
import type { MilkyAccountFormState, MilkyConnectionMode } from './types.js';

export interface MilkyAccountFormProps {
  readonly initialForm: MilkyAccountFormState;
  readonly submitting: boolean;
  readonly submitError: string | null;
  readonly requiresMigrationConfirm: boolean;
  readonly localeOverride?: ConsoleLocale;
  readonly onCancel: () => void;
  readonly onSubmit: (request: {
    readonly action: 'add' | 'update' | 'replace';
    readonly id: string;
    readonly values: Record<string, string>;
    readonly confirmMigration: boolean;
  }) => void | Promise<void>;
}

const MODE_LABELS: Readonly<Record<MilkyConnectionMode, { readonly zh: string; readonly en: string }>> = {
  ws: { zh: 'WS 正向', en: 'Forward WS' },
  sse: { zh: 'SSE 流', en: 'SSE Stream' },
  webhook: { zh: 'Webhook', en: 'Webhook' },
  wss: { zh: '反向 WSS', en: 'Reverse WSS' },
};

export function MilkyAccountForm({
  initialForm,
  submitting,
  submitError,
  requiresMigrationConfirm,
  localeOverride,
  onCancel,
  onSubmit,
}: MilkyAccountFormProps) {
  const detectedLocale = useCurrentLocale();
  const locale = (localeOverride ?? detectedLocale) === 'en' ? 'en' : 'zh-CN';
  const msg = MILKY_WORKBENCH_MESSAGES[locale];

  const [form, setForm] = useState<MilkyAccountFormState>(initialForm);
  const [localError, setLocalError] = useState<string | null>(null);
  const [showToken, setShowToken] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const idInputId = useId();
  const modeSelectId = useId();
  const baseUrlInputId = useId();
  const pathInputId = useId();
  const reconnectInputId = useId();
  const heartbeatInputId = useId();
  const tokenInputId = useId();
  const prefixInputId = useId();

  useEffect(() => {
    setForm(initialForm);
    setLocalError(null);
    setShowToken(false);
    setCopiedKey(null);
  }, [initialForm]);

  const replacing = useMemo(() => isMilkyIdentityReplaced(form), [form]);
  const apiPreview = useMemo(() => buildMilkyApiPreview(form.baseUrl), [form.baseUrl]);
  const eventPreview = useMemo(
    () => buildMilkyEventPreview(form.connection, form.baseUrl, form.path),
    [form.connection, form.baseUrl, form.path],
  );

  const activeError = localError || submitError;
  const isEnvToken = /^\$\{[A-Z0-9_]+\}$/u.test(form.accessToken.trim());
  const needsPath = form.connection === 'webhook' || form.connection === 'wss';
  const needsReconnect = form.connection === 'ws' || form.connection === 'sse';
  const needsHeartbeat = form.connection === 'ws' || form.connection === 'wss';

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((current) => (current === key ? null : current)), 1800);
    }
  };

  const applyMode = (nextMode: MilkyConnectionMode) => {
    setLocalError(null);
    setForm((prev) => ({
      ...prev,
      connection: nextMode,
      path: prev.path.trim() || '/milky/event',
      reconnectInterval: prev.reconnectInterval.trim() || '5000',
      heartbeatInterval: prev.heartbeatInterval.trim() || '30000',
    }));
  };

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLocalError(null);
    const parsed = validateAndBuildMilkyPayload(form, locale);
    if (!parsed.ok) {
      setLocalError(parsed.error);
      return;
    }
    const action = form.mode === 'add' ? 'add' : parsed.replacing ? 'replace' : 'update';
    void onSubmit({
      action,
      id: parsed.id,
      values: parsed.values,
      confirmMigration: false,
    });
  };

  return (
    <form onSubmit={handleFormSubmit}>
      <ContentStack gap="stack">
        {activeError ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{activeError}</AlertDescription>
          </Alert>
        ) : null}

        {replacing ? (
          <Alert variant="warning">
            <AlertDescription>{msg.formIdentityNotice}</AlertDescription>
          </Alert>
        ) : null}

        {requiresMigrationConfirm ? (
          <Alert>
            <AlertDescription>{msg.formMigrationNotice}</AlertDescription>
          </Alert>
        ) : null}

        <ContentStack direction="row" gap="tight" align="center" wrap>
          <span className="text-label font-medium text-muted-foreground">{msg.formModeChipsLabel}</span>
          {MILKY_CONNECTION_MODES.map((mode) => (
            <Chip
              key={mode}
              tone={mode === 'ws' ? 1 : mode === 'sse' ? 2 : mode === 'webhook' ? 3 : 4}
              pressed={form.connection === mode}
              disabled={submitting}
              onPressedChange={() => applyMode(mode)}
              className="console-touch"
            >
              {locale === 'en' ? MODE_LABELS[mode].en : MODE_LABELS[mode].zh}
            </Chip>
          ))}
        </ContentStack>

        <Grid min="14rem">
          <FormField
            label={msg.formIdLabel}
            htmlFor={idInputId}
            hint={msg.formIdHint}
            required
          >
            <Input
              id={idInputId}
              value={form.id}
              disabled={submitting}
              placeholder="milky-bot"
              autoComplete="off"
              onChange={(e) => setForm((prev) => ({ ...prev, id: e.target.value }))}
            />
          </FormField>

          <FormField label={msg.formModeLabel} htmlFor={modeSelectId}>
            <SelectField
              id={modeSelectId}
              value={form.connection}
              disabled={submitting}
              options={[
                { value: 'ws', label: msg.modeWsFull },
                { value: 'sse', label: msg.modeSseFull },
                { value: 'webhook', label: msg.modeWebhookFull },
                { value: 'wss', label: msg.modeWssFull },
              ]}
              onValueChange={(value) => {
                const mode: MilkyConnectionMode = value === 'sse' || value === 'webhook' || value === 'wss'
                  ? value
                  : 'ws';
                applyMode(mode);
              }}
            />
          </FormField>

          <FormField
            label={msg.formBaseUrlLabel}
            htmlFor={baseUrlInputId}
            hint={msg.formBaseUrlHint}
            required
            full
          >
            <Input
              id={baseUrlInputId}
              value={form.baseUrl}
              disabled={submitting}
              placeholder="http://127.0.0.1:3000"
              onChange={(e) => setForm((prev) => ({ ...prev, baseUrl: e.target.value }))}
            />
          </FormField>

          {needsPath ? (
            <FormField
              label={msg.formPathLabel}
              htmlFor={pathInputId}
              hint={msg.formPathHint}
              required
              full
            >
              <Input
                id={pathInputId}
                value={form.path}
                disabled={submitting}
                placeholder="/milky/event"
                onChange={(e) => setForm((prev) => ({ ...prev, path: e.target.value }))}
              />
            </FormField>
          ) : null}

          {needsReconnect ? (
            <FormField
              label={msg.formReconnectLabel}
              htmlFor={reconnectInputId}
              hint={msg.formReconnectHint}
            >
              <Input
                id={reconnectInputId}
                inputMode="numeric"
                value={form.reconnectInterval}
                disabled={submitting}
                placeholder="5000"
                onChange={(e) => setForm((prev) => ({ ...prev, reconnectInterval: e.target.value }))}
              />
            </FormField>
          ) : null}

          {needsHeartbeat ? (
            <FormField
              label={msg.formHeartbeatLabel}
              htmlFor={heartbeatInputId}
              hint={msg.formHeartbeatHint}
            >
              <Input
                id={heartbeatInputId}
                inputMode="numeric"
                value={form.heartbeatInterval}
                disabled={submitting}
                placeholder="30000"
                onChange={(e) => setForm((prev) => ({ ...prev, heartbeatInterval: e.target.value }))}
              />
            </FormField>
          ) : null}

          <FormField
            label={msg.formPrefixLabel}
            htmlFor={prefixInputId}
            hint={msg.formPrefixHint}
            full={!needsReconnect && !needsHeartbeat}
          >
            <Input
              id={prefixInputId}
              value={form.commandPrefix}
              disabled={submitting}
              placeholder="/"
              onChange={(e) => setForm((prev) => ({ ...prev, commandPrefix: e.target.value }))}
            />
          </FormField>

          <FormField
            label={msg.formTokenLabel}
            htmlFor={tokenInputId}
            hint={msg.formTokenHint}
            full
          >
            <ContentStack direction="row" gap="tight" align="center" wrap>
              <div className="min-w-0 flex-1">
                <Input
                  id={tokenInputId}
                  type={showToken || isEnvToken ? 'text' : 'password'}
                  value={form.accessToken}
                  disabled={submitting}
                  placeholder="Bearer token / ${MILKY_ACCESS_TOKEN}"
                  autoComplete="new-password"
                  onChange={(e) => setForm((prev) => ({ ...prev, accessToken: e.target.value }))}
                />
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={submitting}
                aria-label={msg.formToggleTokenAria}
                onClick={() => setShowToken((prev) => !prev)}
                className="console-touch"
              >
                {showToken ? <IconEyeOff /> : <IconEye />}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={submitting}
                onClick={() => {
                  const nextToken = generateMilkyToken(24);
                  setForm((prev) => ({ ...prev, accessToken: nextToken }));
                  setShowToken(true);
                }}
                className="console-touch"
              >
                <IconKeyRound />
                {msg.formGenerateToken}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!form.accessToken || form.accessToken === '••••••'}
                onClick={() => void handleCopy('token', form.accessToken)}
                className="console-touch"
              >
                {copiedKey === 'token' ? <IconCheck /> : <IconCopy />}
                {copiedKey === 'token' ? msg.pipeCopied : msg.copyUrl}
              </Button>
            </ContentStack>
          </FormField>
        </Grid>

        <ContentStack gap="tight" className="rounded-sub bg-sunken p-4">
          <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
            <ContentStack direction="row" gap="tight" align="center">
              <IconMilky className="text-muted-foreground" />
              <span className="text-label font-medium text-foreground">{msg.formPreviewTitle}</span>
            </ContentStack>
            <Badge variant="outline">{form.connection.toUpperCase()}</Badge>
          </ContentStack>

          <ContentStack gap="tight">
            <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
              <span className="text-xs text-muted-foreground">{msg.guideApiLabel}</span>
              <CodeText className="break-all">{`POST ${apiPreview}`}</CodeText>
            </ContentStack>

            <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
              <span className="text-xs text-muted-foreground">{msg.guideEventLabel}</span>
              <ContentStack direction="row" gap="tight" align="center" wrap>
                <CodeText className="break-all">{eventPreview}</CodeText>
                <Button
                  type="button"
                  variant="white"
                  size="sm"
                  onClick={() => void handleCopy('event', eventPreview)}
                  className="console-touch"
                >
                  {copiedKey === 'event' ? <IconCheck /> : <IconCopy />}
                  {copiedKey === 'event' ? msg.pipeCopied : msg.copyUrl}
                </Button>
              </ContentStack>
            </ContentStack>

            <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
              <span className="text-xs text-muted-foreground">{msg.formPreviewAuth}</span>
              <CodeText className="break-all">Authorization: Bearer &lt;token&gt; / ?access_token=</CodeText>
            </ContentStack>
          </ContentStack>
        </ContentStack>

        <ContentStack direction="row" gap="tight" justify="end" wrap className="pt-2">
          <Button
            type="button"
            variant="secondary"
            disabled={submitting}
            onClick={onCancel}
            className="console-touch"
          >
            {msg.formCancel}
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={submitting}
            disabled={submitting}
            className="console-touch"
          >
            {submitting
              ? msg.formSubmitting
              : form.mode === 'add'
                ? msg.formSubmitAdd
                : replacing
                  ? msg.formSubmitReplace
                  : msg.formSubmitUpdate}
          </Button>
        </ContentStack>
      </ContentStack>
    </form>
  );
}
