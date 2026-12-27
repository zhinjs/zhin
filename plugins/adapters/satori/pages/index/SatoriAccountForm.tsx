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
  IconSatori,
} from './icons.js';
import { SATORI_WORKBENCH_MESSAGES } from './messages.js';
import {
  SATORI_PLATFORM_PRESETS,
  buildSatoriApiPreview,
  buildSatoriWebhookPreview,
  buildSatoriWsPreview,
  copyTextToClipboard,
  generateSatoriToken,
  isSatoriIdentityReplaced,
  validateAndBuildSatoriPayload,
} from './rpc.js';
import type { SatoriAccountFormState, SatoriConnectionMode } from './types.js';

export interface SatoriAccountFormProps {
  readonly initialForm: SatoriAccountFormState;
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

export function SatoriAccountForm({
  initialForm,
  submitting,
  submitError,
  requiresMigrationConfirm,
  localeOverride,
  onCancel,
  onSubmit,
}: SatoriAccountFormProps) {
  const detectedLocale = useCurrentLocale();
  const locale = (localeOverride ?? detectedLocale) === 'en' ? 'en' : 'zh-CN';
  const msg = SATORI_WORKBENCH_MESSAGES[locale];

  const [form, setForm] = useState<SatoriAccountFormState>(initialForm);
  const [localError, setLocalError] = useState<string | null>(null);
  const [showToken, setShowToken] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const idInputId = useId();
  const platformInputId = useId();
  const userIdInputId = useId();
  const modeSelectId = useId();
  const baseUrlInputId = useId();
  const pathInputId = useId();
  const heartbeatInputId = useId();
  const tokenInputId = useId();
  const prefixInputId = useId();

  useEffect(() => {
    setForm(initialForm);
    setLocalError(null);
    setShowToken(false);
    setCopiedKey(null);
  }, [initialForm]);

  const replacing = useMemo(() => isSatoriIdentityReplaced(form), [form]);
  const apiPreview = useMemo(() => buildSatoriApiPreview(form.baseUrl), [form.baseUrl]);
  const wsPreview = useMemo(() => buildSatoriWsPreview(form.baseUrl), [form.baseUrl]);
  const webhookPreview = useMemo(() => buildSatoriWebhookPreview(form.path), [form.path]);

  const activeError = localError || submitError;
  const isEnvToken = /^\$\{[A-Z0-9_]+\}$/u.test(form.token.trim());

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((current) => (current === key ? null : current)), 1800);
    }
  };

  const applyPreset = (mode: SatoriConnectionMode) => {
    setLocalError(null);
    if (mode === 'ws') {
      setForm((prev) => ({
        ...prev,
        connection: 'ws',
        baseUrl: prev.baseUrl.trim() || 'http://127.0.0.1:5140',
        heartbeatInterval: prev.heartbeatInterval.trim() || '10000',
      }));
      return;
    }
    setForm((prev) => ({
      ...prev,
      connection: 'webhook',
      baseUrl: prev.baseUrl.trim() || 'http://127.0.0.1:5140',
      path: prev.path.trim() || '/satori/webhook',
    }));
  };

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLocalError(null);
    const parsed = validateAndBuildSatoriPayload(form, locale);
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

        {form.mode === 'add' ? (
          <ContentStack direction="row" gap="tight" align="center" wrap>
            <span className="text-label font-medium text-muted-foreground">{msg.formQuickPreset}</span>
            <Chip
              tone={1}
              pressed={form.connection === 'ws'}
              onPressedChange={() => applyPreset('ws')}
              className="console-touch"
            >
              {msg.formPresetWs}
            </Chip>
            <Chip
              tone={2}
              pressed={form.connection === 'webhook'}
              onPressedChange={() => applyPreset('webhook')}
              className="console-touch"
            >
              {msg.formPresetWebhook}
            </Chip>
          </ContentStack>
        ) : null}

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
              placeholder="satori-qq-bot"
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
                { value: 'ws', label: msg.formModeWs },
                { value: 'webhook', label: msg.formModeWebhook },
              ]}
              onValueChange={(value) => applyPreset(value === 'webhook' ? 'webhook' : 'ws')}
            />
          </FormField>

          <FormField
            label={msg.formPlatformLabel}
            htmlFor={platformInputId}
            hint={msg.formPlatformHint}
            required
          >
            <ContentStack gap="tight">
              <Input
                id={platformInputId}
                value={form.platform}
                disabled={submitting}
                placeholder="chronocat"
                autoComplete="off"
                onChange={(e) => setForm((prev) => ({ ...prev, platform: e.target.value }))}
              />
              <ContentStack direction="row" gap="tight" wrap>
                {SATORI_PLATFORM_PRESETS.map((preset) => (
                  <Chip
                    key={preset}
                    pressed={form.platform === preset}
                    disabled={submitting}
                    onPressedChange={() => setForm((prev) => ({ ...prev, platform: preset }))}
                    className="console-touch"
                  >
                    {preset}
                  </Chip>
                ))}
              </ContentStack>
            </ContentStack>
          </FormField>

          <FormField
            label={msg.formUserIdLabel}
            htmlFor={userIdInputId}
            hint={msg.formUserIdHint}
            required
          >
            <Input
              id={userIdInputId}
              value={form.userId}
              disabled={submitting}
              placeholder="123456789"
              autoComplete="off"
              onChange={(e) => setForm((prev) => ({ ...prev, userId: e.target.value }))}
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
              placeholder="http://127.0.0.1:5140"
              onChange={(e) => setForm((prev) => ({ ...prev, baseUrl: e.target.value }))}
            />
          </FormField>

          {form.connection === 'webhook' ? (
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
                placeholder="/satori/webhook"
                onChange={(e) => setForm((prev) => ({ ...prev, path: e.target.value }))}
              />
            </FormField>
          ) : (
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
                placeholder="10000"
                onChange={(e) => setForm((prev) => ({ ...prev, heartbeatInterval: e.target.value }))}
              />
            </FormField>
          )}

          <FormField
            label={msg.formPrefixLabel}
            htmlFor={prefixInputId}
            hint={msg.formPrefixHint}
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
                  value={form.token}
                  disabled={submitting}
                  placeholder="Bearer token / ${SATORI_TOKEN}"
                  autoComplete="new-password"
                  onChange={(e) => setForm((prev) => ({ ...prev, token: e.target.value }))}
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
                  const nextToken = generateSatoriToken(24);
                  setForm((prev) => ({ ...prev, token: nextToken }));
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
                disabled={!form.token || form.token === '••••••'}
                onClick={() => void handleCopy('token', form.token)}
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
              <IconSatori className="text-muted-foreground" />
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
              <span className="text-xs text-muted-foreground">
                {form.connection === 'webhook' ? msg.guideWebhookLabel : msg.guideWsLabel}
              </span>
              <ContentStack direction="row" gap="tight" align="center" wrap>
                <CodeText className="break-all">
                  {form.connection === 'webhook' ? webhookPreview : wsPreview}
                </CodeText>
                <Button
                  type="button"
                  variant="white"
                  size="sm"
                  onClick={() =>
                    void handleCopy(
                      'endpoint',
                      form.connection === 'webhook' ? webhookPreview : wsPreview,
                    )
                  }
                  className="console-touch"
                >
                  {copiedKey === 'endpoint' ? <IconCheck /> : <IconCopy />}
                  {copiedKey === 'endpoint' ? msg.pipeCopied : msg.copyUrl}
                </Button>
              </ContentStack>
            </ContentStack>

            <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
              <span className="text-xs text-muted-foreground">{msg.formPreviewHeaders}</span>
              <CodeText className="break-all">
                {`Satori-Platform: ${form.platform.trim() || '*'} / Satori-User-ID: ${form.userId.trim() || '*'}`}
              </CodeText>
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
