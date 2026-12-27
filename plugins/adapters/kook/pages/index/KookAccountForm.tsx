import React, { type FormEvent } from 'react';
import { Check, Copy, KeyRound, Sparkles } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  Checkbox,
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
  buildWebhookPreviewUrl,
  generateCryptoSecret,
  KOOK_LOG_LEVEL_OPTIONS,
  type ConsoleLocale,
} from './kookApi.js';
function pickI18nText(locale: ConsoleLocale, zh: string, en: string): string {
  return locale.startsWith('zh') ? zh : en;
}

export interface KookEditorState {
  readonly mode: 'add' | 'edit';
  readonly instanceId?: string;
  readonly originalId?: string;
  readonly id: string;
  readonly values: Record<string, string>;
  readonly originalValues: Record<string, string>;
  readonly disablePrefix: boolean;
  readonly baseGeneration: number;
  readonly baseRevision: number | null;
}

export interface KookAccountFormProps {
  readonly editor: KookEditorState;
  readonly onChange: (updater: (cur: KookEditorState | undefined) => KookEditorState | undefined) => void;
  readonly onSave: (startAfterAdd: boolean) => void | Promise<void>;
  readonly onCancel: () => void;
  readonly busyKey?: string;
  readonly error?: string;
  readonly copiedKey?: string;
  readonly onCopyUrl: (key: string, url: string) => void;
  readonly fieldLookup: ReadonlyMap<string, AdapterConsoleFieldView>;
  readonly locale: ConsoleLocale;
  readonly t: (zh: string, values?: IntlMessageValues) => string;
}

export function KookAccountForm({
  editor,
  onChange,
  onSave,
  onCancel,
  busyKey,
  error,
  copiedKey,
  onCopyUrl,
  fieldLookup,
  locale,
  t,
}: KookAccountFormProps) {
  const editorConnection = (editor.values.connection ?? 'websocket') === 'webhook' ? 'webhook' : 'websocket';
  const editorReplacing = editor.mode === 'edit' && editor.id.trim() !== (editor.originalId ?? '');
  const webhookEditorUrl = buildWebhookPreviewUrl(editor.values.webhookPath);
  const busy = Boolean(busyKey);

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void onSave(editor.mode === 'add');
  };

  return (
    <form onSubmit={handleFormSubmit}>
      <ContentStack gap="stack">
        {error ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        <FormField
          label={t('账号 ID')}
          htmlFor="kook-field-id"
          required
          hint={editor.mode === 'edit' ? t('更换账号 ID 将创建新身份并停用原实例。') : t('用于在控制台区分多个 KOOK 机器人账号。')}
        >
          <Input
            id="kook-field-id"
            value={editor.id}
            placeholder={t('例如 kook-main')}
            disabled={busy}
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
              { value: 'websocket', label: 'WebSocket' },
              { value: 'webhook', label: 'Webhook' },
            ]}
          />
        </FormField>

        <FormField
          label={t('Bot Token (机器人令牌)')}
          htmlFor="kook-field-token"
          required={editor.mode === 'add'}
          hint={editor.mode === 'edit' && editor.originalValues.token === '••••••' ? t('已配置（留空保持不变）') : undefined}
        >
          <SecretInput
            id="kook-field-token"
            autoComplete="off"
            value={editor.values.token ?? ''}
            placeholder={editor.mode === 'edit' && editor.originalValues.token === '••••••' ? t('已配置（留空保持不变）') : t('1/MTIzNDU=/...')}
            disabled={busy}
            onChange={(e) => onChange((cur) => (
              cur ? { ...cur, values: { ...cur.values, token: e.target.value } } : cur
            ))}
          />
        </FormField>

        {editorConnection === 'webhook' ? (
          <Card>
            <CardContent>
              <ContentStack gap="stack">
                <FormField label={t('Webhook 回调预览')}>
                  <ContentStack direction="row" gap="tight" align="center" wrap>
                    <CodeText className="break-all">{webhookEditorUrl}</CodeText>
                    <Button
                      type="button"
                      variant="white"
                      size="sm"
                      onClick={() => onCopyUrl('editor-url', webhookEditorUrl)}
                      className="console-touch"
                    >
                      {copiedKey === 'editor-url' ? <Check className="size-4" /> : <Copy className="size-4" />}
                      {copiedKey === 'editor-url' ? t('已复制') : t('复制回调 URL')}
                    </Button>
                  </ContentStack>
                </FormField>

                <FormField label={t('Webhook 本地路径')} htmlFor="kook-field-webhookPath">
                  <Input
                    id="kook-field-webhookPath"
                    value={editor.values.webhookPath ?? '/kook/webhook'}
                    placeholder="/kook/webhook"
                    disabled={busy}
                    onChange={(e) => onChange((cur) => (
                      cur ? { ...cur, values: { ...cur.values, webhookPath: e.target.value } } : cur
                    ))}
                  />
                </FormField>

                <FormField
                  label={t('Verify Token')}
                  htmlFor="kook-field-verify-token"
                  required={editor.mode === 'add' || editor.originalValues.verify_token !== '••••••'}
                  hint={t('使用加密随机生成器填充，建议保存后同步到 KOOK 开发者后台。')}
                >
                  <ContentStack direction="row" gap="tight" align="center">
                    <SecretInput
                      id="kook-field-verify-token"
                      autoComplete="off"
                      value={editor.values.verify_token ?? ''}
                      placeholder={editor.originalValues.verify_token === '••••••' ? t('已配置（留空保持不变）') : 'Verify Token'}
                      disabled={busy}
                      onChange={(e) => onChange((cur) => (
                        cur ? { ...cur, values: { ...cur.values, verify_token: e.target.value } } : cur
                      ))}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        const secret = generateCryptoSecret(20);
                        onChange((cur) => (cur ? { ...cur, values: { ...cur.values, verify_token: secret } } : cur));
                      }}
                      className="console-touch"
                    >
                      <Sparkles className="size-4" />
                      {t('随机生成')}
                    </Button>
                  </ContentStack>
                </FormField>

                <FormField label={t('Encrypt Key')} htmlFor="kook-field-encrypt-key">
                  <ContentStack direction="row" gap="tight" align="center">
                    <SecretInput
                      id="kook-field-encrypt-key"
                      autoComplete="off"
                      value={editor.values.encrypt_key ?? ''}
                      placeholder={editor.originalValues.encrypt_key === '••••••' ? t('已配置（留空保持不变）') : 'Encrypt Key'}
                      disabled={busy}
                      onChange={(e) => onChange((cur) => (
                        cur ? { ...cur, values: { ...cur.values, encrypt_key: e.target.value } } : cur
                      ))}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        const secret = generateCryptoSecret(16);
                        onChange((cur) => (cur ? { ...cur, values: { ...cur.values, encrypt_key: secret } } : cur));
                      }}
                      className="console-touch"
                    >
                      <KeyRound className="size-4" />
                      {t('随机生成')}
                    </Button>
                  </ContentStack>
                </FormField>
              </ContentStack>
            </CardContent>
          </Card>
        ) : null}

        <Grid min="13rem">
          <FormField
            label={t('指令前缀')}
            htmlFor="kook-field-commandPrefix"
            hint={t('仅用于该账号的指令触发前缀（如 # 或 !）；留空则沿用全局配置。')}
          >
            <ContentStack gap="tight">
              <Input
                id="kook-field-commandPrefix"
                value={editor.disablePrefix ? '' : (editor.values.commandPrefix ?? '')}
                placeholder="# / !"
                disabled={busy || editor.disablePrefix}
                onChange={(e) => onChange((cur) => (
                  cur ? { ...cur, values: { ...cur.values, commandPrefix: e.target.value } } : cur
                ))}
              />
              <ContentStack direction="row" gap="tight" align="center">
                <Checkbox
                  id="kook-disable-prefix"
                  checked={editor.disablePrefix}
                  disabled={busy}
                  onCheckedChange={(checked) => onChange((cur) => (
                    cur ? { ...cur, disablePrefix: checked === true } : cur
                  ))}
                />
                <label htmlFor="kook-disable-prefix" className="text-xs text-muted-foreground cursor-pointer">
                  {t('禁用此账号的指令前缀（仅响应 @提及或私聊）')}
                </label>
              </ContentStack>
            </ContentStack>
          </FormField>

          <FormField label={t('SDK 日志级别（8 档）')} htmlFor="kook-field-logLevel">
            <SelectField
              id="kook-field-logLevel"
              value={editor.values.logLevel ?? 'info'}
              disabled={busy}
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
                return KOOK_LOG_LEVEL_OPTIONS.map((opt) => ({
                  value: opt.value,
                  label: locale === 'en' ? opt.enLabel : opt.zhLabel,
                }));
              })()}
            />
          </FormField>
        </Grid>

        <Disclosure summary={t('高级参数（重连、消息忽略与本地代理）')}>
          <Grid min="13rem" className="pt-2">
            <FormField label={t('消息忽略策略')} htmlFor="kook-field-ignore">
              <SelectField
                id="kook-field-ignore"
                value={editor.values.ignore ?? 'bot'}
                disabled={busy}
                onValueChange={(val) => onChange((cur) => (
                  cur ? { ...cur, values: { ...cur.values, ignore: val } } : cur
                ))}
                options={[
                  { value: 'bot', label: t('忽略所有机器人 (bot)') },
                  { value: 'self', label: t('仅忽略自身 (self)') },
                ]}
              />
            </FormField>

            <FormField label={t('请求超时 (ms)')} htmlFor="kook-field-timeout">
              <Input
                id="kook-field-timeout"
                type="number"
                value={editor.values.timeout ?? ''}
                placeholder="10000"
                disabled={busy}
                onChange={(e) => onChange((cur) => (
                  cur ? { ...cur, values: { ...cur.values, timeout: e.target.value } } : cur
                ))}
              />
            </FormField>

            <FormField label={t('最大重试次数')} htmlFor="kook-field-max-retry">
              <Input
                id="kook-field-max-retry"
                type="number"
                value={editor.values.max_retry ?? ''}
                placeholder="3"
                disabled={busy}
                onChange={(e) => onChange((cur) => (
                  cur ? { ...cur, values: { ...cur.values, max_retry: e.target.value } } : cur
                ))}
              />
            </FormField>

            <FormField label={t('SDK 数据目录')} htmlFor="kook-field-data-dir">
              <Input
                id="kook-field-data-dir"
                value={editor.values.data_dir ?? ''}
                placeholder="./data/kook"
                disabled={busy}
                onChange={(e) => onChange((cur) => (
                  cur ? { ...cur, values: { ...cur.values, data_dir: e.target.value } } : cur
                ))}
              />
            </FormField>

            <FormField label={t('API 回环代理端口')} htmlFor="kook-field-api-proxy">
              <Input
                id="kook-field-api-proxy"
                type="number"
                value={editor.values['apiProxy.port'] ?? ''}
                placeholder="7890"
                disabled={busy}
                onChange={(e) => onChange((cur) => (
                  cur ? { ...cur, values: { ...cur.values, 'apiProxy.port': e.target.value } } : cur
                ))}
              />
            </FormField>

            <FormField label={t('Gateway 回环代理端口')} htmlFor="kook-field-stream-proxy">
              <Input
                id="kook-field-stream-proxy"
                type="number"
                value={editor.values['streamProxy.port'] ?? ''}
                placeholder="7890"
                disabled={busy}
                onChange={(e) => onChange((cur) => (
                  cur ? { ...cur, values: { ...cur.values, 'streamProxy.port': e.target.value } } : cur
                ))}
              />
            </FormField>

            <FormField label={t('Gateway TLS 主机名')} htmlFor="kook-field-stream-serverName" full>
              <Input
                id="kook-field-stream-serverName"
                value={editor.values['streamProxy.serverName'] ?? ''}
                placeholder="gateway.kookapp.cn"
                disabled={busy}
                onChange={(e) => onChange((cur) => (
                  cur ? { ...cur, values: { ...cur.values, 'streamProxy.serverName': e.target.value } } : cur
                ))}
              />
            </FormField>
          </Grid>
        </Disclosure>

        <ContentStack direction="row" gap="tight" justify="end" wrap className="pt-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={onCancel}
            className="console-touch"
          >
            {t('取消')}
          </Button>
          {editor.mode === 'add' ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                loading={busyKey === 'dialog:add'}
                disabled={busy}
                onClick={() => void onSave(false)}
                className="console-touch"
              >
                {t('仅保存')}
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                loading={busyKey === 'dialog:add-start'}
                disabled={busy}
                className="console-touch"
              >
                {t('保存并启动')}
              </Button>
            </>
          ) : (
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={busyKey === 'dialog:update' || busyKey === 'dialog:replace'}
              disabled={busy}
              className="console-touch"
            >
              {editorReplacing ? t('替换并保存') : t('保存修改')}
            </Button>
          )}
        </ContentStack>
      </ContentStack>
    </form>
  );
}
