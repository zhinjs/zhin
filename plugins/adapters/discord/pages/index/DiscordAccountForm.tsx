import React, { useMemo } from 'react';
import { Check, Copy } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  Checkbox,
  Chip,
  CodeText,
  ContentStack,
  Disclosure,
  FormField,
  Grid,
  Input,
  Segmented,
  SelectField,
} from '@zhin.js/ui';
import { SecretInput, type AdapterConsoleFieldView, type IntlMessageValues } from '@zhin.js/client';
import {
  BASIC_DISCORD_INTENT_BITS,
  buildInteractionsPreviewUrl,
  DEFAULT_DISCORD_INTENT_BITS,
  DISCORD_INTENT_OPTIONS,
  DISCORD_LOG_LEVEL_OPTIONS,
  DISCORD_MESSAGE_CONTENT_BIT,
  formatIntentBitsText,
  parseIntentBitsText,
  type ConsoleLocale,
} from './discordApi.js';
function pickI18nText(locale: ConsoleLocale, zh: string, en: string): string {
  return locale.startsWith('zh') ? zh : en;
}

export interface DiscordEditorState {
  readonly mode: 'add' | 'edit';
  readonly instanceId?: string;
  readonly originalId?: string;
  readonly originalApplicationId?: string;
  readonly id: string;
  readonly values: Record<string, string>;
  readonly originalValues: Record<string, string>;
  readonly disablePrefix: boolean;
  readonly baseGeneration: number;
  readonly baseRevision: number | null;
}

export interface DiscordAccountFormProps {
  readonly editor: DiscordEditorState;
  readonly editorReplacing: boolean;
  readonly editorError?: string;
  readonly busyKey?: string;
  readonly locale: ConsoleLocale;
  readonly fieldLookup: ReadonlyMap<string, AdapterConsoleFieldView>;
  readonly copiedKey?: string;
  readonly onCopy: (key: string, value: string) => void;
  readonly onChange: React.Dispatch<React.SetStateAction<DiscordEditorState | undefined>>;
  readonly t: (zh: string, values?: IntlMessageValues) => string;
}

export function DiscordAccountForm({
  editor,
  editorReplacing,
  editorError,
  busyKey,
  locale,
  fieldLookup,
  copiedKey,
  onCopy,
  onChange,
  t,
}: DiscordAccountFormProps) {
  const editorConnection = (editor.values.connection ?? 'gateway') === 'interactions' ? 'interactions' : 'gateway';
  const selectedIntentBits = useMemo(
    () => parseIntentBitsText(editor.values.intents),
    [editor.values.intents],
  );
  const effectiveIntentBits = selectedIntentBits.length > 0 ? selectedIntentBits : [...DEFAULT_DISCORD_INTENT_BITS];
  const editorHasMessageContent = effectiveIntentBits.includes(DISCORD_MESSAGE_CONTENT_BIT);
  const interactionsPreviewUrl = buildInteractionsPreviewUrl(editor.values.interactionsPath);
  const isBusy = Boolean(busyKey);

  const toggleIntentBit = (bit: number, enabled: boolean) => {
    onChange((cur) => {
      if (!cur) return cur;
      const base = parseIntentBitsText(cur.values.intents);
      const next = enabled
        ? (base.includes(bit) ? base : [...base, bit])
        : base.filter((item) => item !== bit);
      return {
        ...cur,
        values: { ...cur.values, intents: formatIntentBitsText(next) },
      };
    });
  };

  return (
    <ContentStack gap="stack">
      {editorError ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{editorError}</AlertDescription>
        </Alert>
      ) : null}

      {editorReplacing ? (
        <Alert variant="warning">
          <AlertDescription>
            {t('更换账号 ID 或 Application ID 将创建新身份并停用原实例。')}
          </AlertDescription>
        </Alert>
      ) : null}

      <FormField
        label={t('账号 ID')}
        htmlFor="discord-field-id"
        required
        hint={
          editor.mode === 'edit' && !editorReplacing
            ? t('更换账号 ID 或 Application ID 将创建新身份并停用原实例。')
            : editor.mode === 'add'
              ? t('用于在控制台区分多个 Discord 机器人实例。')
              : undefined
        }
      >
        <Input
          id="discord-field-id"
          value={editor.id}
          placeholder={t('例如 discord-main')}
          disabled={isBusy}
          onChange={(e) => onChange((cur) => (cur ? { ...cur, id: e.target.value } : cur))}
        />
      </FormField>

      <FormField label={t('连接方式')}>
        <Segmented
          aria-label={t('连接方式')}
          value={editorConnection}
          onValueChange={(val) => onChange((cur) => (
            cur ? { ...cur, values: { ...cur.values, connection: val } } : cur
          ))}
          options={[
            { value: 'gateway', label: 'Gateway' },
            { value: 'interactions', label: 'Interactions' },
          ]}
        />
      </FormField>

      <FormField
        label={t('Bot Token (机器人令牌)')}
        htmlFor="discord-field-token"
        required={editor.mode === 'add'}
        hint={editor.mode === 'edit' && editor.originalValues.token === '••••••' ? t('已配置（留空保持不变）') : undefined}
      >
        <SecretInput
          id="discord-field-token"
          autoComplete="off"
          value={editor.values.token ?? ''}
          placeholder={
            editor.mode === 'edit' && editor.originalValues.token === '••••••'
              ? t('已配置（留空保持不变）')
              : t('MTIzNDU2Nzg5MDEyMzQ1Njc4OQ.G...')
          }
          disabled={isBusy}
          onChange={(e) => onChange((cur) => (
            cur ? { ...cur, values: { ...cur.values, token: e.target.value } } : cur
          ))}
        />
      </FormField>

      {editorConnection === 'gateway' ? (
        <Card>
          <CardContent>
            <ContentStack gap="stack">
              <FormField
                label={t('Gateway Intents (权限意图)')}
                hint={!editorHasMessageContent ? t('提示：未勾选 MessageContent (32768) 将导致服务器普通频道消息内容为空。') : undefined}
              >
                <ContentStack gap="tight">
                  <ContentStack direction="row" gap="tight" wrap>
                    <Chip
                      type="button"
                      pressed={formatIntentBitsText(selectedIntentBits) === formatIntentBitsText(DEFAULT_DISCORD_INTENT_BITS)}
                      onClick={() => onChange((cur) => (
                        cur ? { ...cur, values: { ...cur.values, intents: formatIntentBitsText(DEFAULT_DISCORD_INTENT_BITS) } } : cur
                      ))}
                      className="console-touch"
                    >
                      {t('推荐默认 (含消息正文)')}
                    </Chip>
                    <Chip
                      type="button"
                      pressed={formatIntentBitsText(selectedIntentBits) === formatIntentBitsText(BASIC_DISCORD_INTENT_BITS)}
                      onClick={() => onChange((cur) => (
                        cur ? { ...cur, values: { ...cur.values, intents: formatIntentBitsText(BASIC_DISCORD_INTENT_BITS) } } : cur
                      ))}
                      className="console-touch"
                    >
                      {t('基础对话')}
                    </Chip>
                    <Chip
                      type="button"
                      pressed={selectedIntentBits.length === 0}
                      onClick={() => onChange((cur) => (
                        cur ? { ...cur, values: { ...cur.values, intents: '' } } : cur
                      ))}
                      className="console-touch"
                    >
                      {t('清空自定义 (沿用默认)')}
                    </Chip>
                  </ContentStack>

                  <ContentStack gap="tight">
                    {DISCORD_INTENT_OPTIONS.map((opt) => (
                      <ContentStack key={opt.key} direction="row" gap="tight" align="center">
                        <Checkbox
                          id={`discord-intent-${opt.bit}`}
                          checked={selectedIntentBits.includes(opt.bit)}
                          disabled={isBusy}
                          onCheckedChange={(checked) => toggleIntentBit(opt.bit, checked === true)}
                        />
                        <label htmlFor={`discord-intent-${opt.bit}`} className="console-form-field-hint cursor-pointer">
                          {t(opt.messageKey)}
                        </label>
                      </ContentStack>
                    ))}
                  </ContentStack>

                  <FormField label={t('Intents 原始位值（逗号分隔整数）')} htmlFor="discord-field-intents-raw">
                    <Input
                      id="discord-field-intents-raw"
                      value={editor.values.intents ?? ''}
                      placeholder="1,512,32768,4096,2,1024"
                      disabled={isBusy}
                      onChange={(e) => onChange((cur) => (
                        cur ? { ...cur, values: { ...cur.values, intents: e.target.value } } : cur
                      ))}
                    />
                  </FormField>
                </ContentStack>
              </FormField>
            </ContentStack>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent>
            <ContentStack gap="stack">
              <FormField label={t('Interactions 回调预览')}>
                <ContentStack direction="row" gap="tight" align="center" wrap>
                  <CodeText className="break-all">{interactionsPreviewUrl}</CodeText>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onCopy('interactions-url', interactionsPreviewUrl)}
                    className="console-touch"
                  >
                    {copiedKey === 'interactions-url' ? <Check /> : <Copy />}
                    {copiedKey === 'interactions-url' ? t('已复制') : t('复制回调地址')}
                  </Button>
                </ContentStack>
              </FormField>

              <FormField label={t('Application ID (应用 ID)')} htmlFor="discord-field-appId" required>
                <Input
                  id="discord-field-appId"
                  value={editor.values.applicationId ?? ''}
                  placeholder="123456789012345678"
                  disabled={isBusy}
                  onChange={(e) => onChange((cur) => (
                    cur ? { ...cur, values: { ...cur.values, applicationId: e.target.value } } : cur
                  ))}
                />
              </FormField>

              <FormField
                label={t('Ed25519 公钥 (Public Key)')}
                htmlFor="discord-field-publicKey"
                required={editor.mode === 'add' || !editor.originalValues.publicKey}
                hint={editor.mode === 'edit' && editor.originalValues.publicKey ? t('已配置（留空保持不变）') : undefined}
              >
                <Input
                  id="discord-field-publicKey"
                  value={editor.values.publicKey ?? ''}
                  placeholder={
                    editor.mode === 'edit' && editor.originalValues.publicKey
                      ? t('已配置（留空保持不变）')
                      : t('64 位十六进制公钥字符串')
                  }
                  disabled={isBusy}
                  onChange={(e) => onChange((cur) => (
                    cur ? { ...cur, values: { ...cur.values, publicKey: e.target.value } } : cur
                  ))}
                />
              </FormField>

              <FormField label={t('Interactions 本地路径')} htmlFor="discord-field-interactionsPath">
                <Input
                  id="discord-field-interactionsPath"
                  value={editor.values.interactionsPath ?? '/discord/interactions'}
                  placeholder="/discord/interactions"
                  disabled={isBusy}
                  onChange={(e) => onChange((cur) => (
                    cur ? { ...cur, values: { ...cur.values, interactionsPath: e.target.value } } : cur
                  ))}
                />
              </FormField>
            </ContentStack>
          </CardContent>
        </Card>
      )}

      <Disclosure summary={t('更多设置')}>
        <ContentStack gap="stack">
          <Grid min="13rem">
            <FormField
              label={t('指令前缀')}
              htmlFor="discord-field-commandPrefix"
              hint={t('仅用于该账号的指令触发前缀（如 / 或 !）；留空则沿用全局配置。')}
            >
              <ContentStack gap="tight">
                <Input
                  id="discord-field-commandPrefix"
                  value={editor.disablePrefix ? '' : (editor.values.commandPrefix ?? '')}
                  placeholder="/ !"
                  disabled={isBusy || editor.disablePrefix}
                  onChange={(e) => onChange((cur) => (
                    cur ? { ...cur, values: { ...cur.values, commandPrefix: e.target.value } } : cur
                  ))}
                />
                <ContentStack direction="row" gap="tight" align="center">
                  <Checkbox
                    id="discord-disable-prefix"
                    checked={editor.disablePrefix}
                    disabled={isBusy}
                    onCheckedChange={(checked) => onChange((cur) => (
                      cur ? { ...cur, disablePrefix: checked === true } : cur
                    ))}
                  />
                  <label htmlFor="discord-disable-prefix" className="console-form-field-hint cursor-pointer">
                    {t('禁用此账号的指令前缀（仅响应 @提及或私聊）')}
                  </label>
                </ContentStack>
              </ContentStack>
            </FormField>

            <FormField label={t('SDK 日志级别（4 档）')} htmlFor="discord-field-logLevel">
              <SelectField
                id="discord-field-logLevel"
                value={editor.values.logLevel ?? 'warn'}
                disabled={isBusy}
                onValueChange={(val) => onChange((cur) => (
                  cur ? { ...cur, values: { ...cur.values, logLevel: val } } : cur
                ))}
                options={(() => {
                  const serverOpts = fieldLookup.get('logLevel')?.options;
                  if (serverOpts && serverOpts.length > 0) {
                    return serverOpts.map((opt) => ({
                      value: opt.value,
                      label: pickI18nText(locale, opt.label, opt.labelI18n?.en ?? opt.label),
                    }));
                  }
                  return DISCORD_LOG_LEVEL_OPTIONS.map((opt) => ({
                    value: opt.value,
                    label: locale === 'en' ? opt.enLabel : opt.zhLabel,
                  }));
                })()}
              />
            </FormField>

            <FormField label={t('状态活动名称')} htmlFor="discord-field-activity-name">
              <Input
                id="discord-field-activity-name"
                value={editor.values['defaultActivity.name'] ?? ''}
                placeholder={t('与 Zhin 对话中')}
                disabled={isBusy}
                onChange={(e) => onChange((cur) => (
                  cur ? { ...cur, values: { ...cur.values, 'defaultActivity.name': e.target.value } } : cur
                ))}
              />
            </FormField>

            <FormField label={t('状态活动类型')} htmlFor="discord-field-activity-type">
              <SelectField
                id="discord-field-activity-type"
                value={editor.values['defaultActivity.type'] ?? 'PLAYING'}
                disabled={isBusy}
                onValueChange={(val) => onChange((cur) => (
                  cur ? { ...cur, values: { ...cur.values, 'defaultActivity.type': val } } : cur
                ))}
                options={[
                  { value: 'PLAYING', label: 'PLAYING' },
                  { value: 'STREAMING', label: 'STREAMING' },
                  { value: 'LISTENING', label: 'LISTENING' },
                  { value: 'WATCHING', label: 'WATCHING' },
                  { value: 'COMPETING', label: 'COMPETING' },
                ]}
              />
            </FormField>

            <FormField label={t('状态直播链接')} htmlFor="discord-field-activity-url" full>
              <Input
                id="discord-field-activity-url"
                value={editor.values['defaultActivity.url'] ?? ''}
                placeholder="https://twitch.tv/..."
                disabled={isBusy}
                onChange={(e) => onChange((cur) => (
                  cur ? { ...cur, values: { ...cur.values, 'defaultActivity.url': e.target.value } } : cur
                ))}
              />
            </FormField>

            {editorConnection === 'gateway' ? (
              <>
                <FormField label={t('REST API 回环代理端口')} htmlFor="discord-field-rest-proxy">
                  <Input
                    id="discord-field-rest-proxy"
                    type="number"
                    value={editor.values['restApiProxy.port'] ?? ''}
                    placeholder="7890"
                    disabled={isBusy}
                    onChange={(e) => onChange((cur) => (
                      cur ? { ...cur, values: { ...cur.values, 'restApiProxy.port': e.target.value } } : cur
                    ))}
                  />
                </FormField>

                <FormField label={t('Gateway 代理地址')} htmlFor="discord-field-gw-proxy">
                  <Input
                    id="discord-field-gw-proxy"
                    value={editor.values.gatewayFaultProxyUrl ?? ''}
                    placeholder="ws://127.0.0.1:7890"
                    disabled={isBusy}
                    onChange={(e) => onChange((cur) => (
                      cur ? { ...cur, values: { ...cur.values, gatewayFaultProxyUrl: e.target.value } } : cur
                    ))}
                  />
                </FormField>
              </>
            ) : (
              <p className="console-form-field-hint">
                {t('仅在 Gateway 模式下支持代理配置；Interactions 模式由 Host HTTP 接收入站。')}
              </p>
            )}
          </Grid>
        </ContentStack>
      </Disclosure>
    </ContentStack>
  );
}
