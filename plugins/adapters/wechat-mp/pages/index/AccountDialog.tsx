import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  CodeText,
  ContentStack,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Grid,
  Input,
  SelectField,
  Switch,
} from '@zhin.js/console-ui';
import { useLocale } from '@zhin.js/client';
import { CheckIcon, CopyIcon, KeyRoundIcon, SparklesIcon, WebhookIcon } from './icons.js';
import {
  buildWebhookCallbackUrl,
  copyText,
  generateEncodingAESKey,
  generateVerificationToken,
  normalizeWebhookPathClient,
} from './rpc.js';
import type {
  AccountEditorState,
  WechatMpEncryptMode,
  WechatMpReplyMode,
  WechatMpWorkbenchDefaults,
} from './types.js';

const DIALOG_DICT: Readonly<Record<string, string>> = {
  '接入微信公众号账号': 'Connect WeChat Official Account',
  '编辑微信公众号配置': 'Edit WeChat MP Configuration',
  '填写微信公众号开发凭证、Webhook 回调路径与加解密配置；支持一键生成合规 Token 与 43 位 EncodingAESKey。':
    'Configure Official Account credentials, webhook path, and message encryption mode.',
  '更新路径、加解密或回复模式；修改账号标识、AppID 或 AppSecret 将自动通过「替换账号」重建实例。':
    'Update path, encryption, or reply mode. Changing ID, AppID, or AppSecret triggers account replacement.',
  '账号标识 (Endpoint ID)': 'Account ID (Endpoint ID)',
  '本地账号名称，例如 wechat-mp-main': 'Local account ID, e.g. wechat-mp-main',
  '公众号 AppID': 'Official Account AppID',
  '留空保留已存储 AppID；填写新值将触发替换账号': 'Leave blank to keep stored AppID; enter a new value to replace',
  '公众号 AppSecret': 'Official Account AppSecret',
  '留空保留已存储密钥；填写新值将触发替换账号': 'Leave blank to keep stored secret; enter a new value to replace',
  '微信公众平台「开发者密码 (AppSecret)」': 'Developer AppSecret from WeChat MP settings',
  'Webhook 回调路径': 'Webhook Callback Path',
  '实时预览完整 URL（填写到微信公众平台「服务器地址 URL」）': 'Live URL preview (paste into WeChat MP Server URL)',
  '服务器配置 Token': 'Server Verification Token',
  '生成 32 位随机 Token': 'Generate 32-char Token',
  '留空保留已存储 Token': 'Leave blank to keep stored Token',
  '消息加解密模式': 'Message Encryption Mode',
  '明文模式 (plain)': 'Plain (plain)',
  '兼容模式 (compatible)': 'Compatible (compatible)',
  '安全模式 (secure)': 'Secure (secure)',
  'EncodingAESKey（43 位字母数字）': 'EncodingAESKey (43 alphanumeric chars)',
  '生成 43 位密钥': 'Generate 43-char Key',
  '留空保留已存储 EncodingAESKey': 'Leave blank to keep stored key',
  '43 位字母数字加解密密钥': '43-char alphanumeric AES key',
  '消息回复模式': 'Reply Mode',
  '被动回复 XML (passive)': 'Passive XML Reply (passive)',
  '客服消息 API (customer_service)': 'Customer Service API (customer_service)',
  '被动回复超时（毫秒）': 'Passive Reply Timeout (ms)',
  '命令前缀': 'Command Prefix',
  '留空表示不限前缀（例如 /、#）': 'Leave empty for unprefixed commands (e.g. /, #)',
  '保存后立即启动该公众号账号': 'Start this account immediately after creation',
  '取消': 'Cancel',
  '创建并保存': 'Create & Save',
  '保存更新': 'Save Changes',
  '替换账号并保存': 'Replace & Save',
  '复制 URL': 'Copy URL',
  '已复制': 'Copied',
  '复制': 'Copy',
  '提示：更改了 Account ID、AppID 或 AppSecret，保存时将执行「替换账号」（endpoint-replace），请同时补全所有必填凭证。':
    'Account ID, AppID, or AppSecret changed: saving will run endpoint-replace and requires all required credentials.',
  '请填写账号标识 (Endpoint ID)。': 'Please enter an Account ID (Endpoint ID).',
  '请填写公众号 AppID。': 'Please enter the Official Account AppID.',
  '创建或替换账号时必须填写 AppSecret。': 'AppSecret is required when adding or replacing an account.',
  '创建或替换账号时必须填写服务器配置 Token。': 'Server Token is required when adding or replacing an account.',
  '兼容/安全模式创建或替换账号时必须填写 EncodingAESKey。': 'EncodingAESKey is required for compatible/secure mode.',
  'EncodingAESKey 必须为 43 位字母或数字（当前 {0} 位）。': 'EncodingAESKey must be 43 alphanumeric characters (currently {0}).',
  '被动回复超时时间必须为 500–5000 之间的毫秒数。': 'Passive reply timeout must be between 500 and 5000 ms.',
};

interface AccountDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly defaults: WechatMpWorkbenchDefaults;
  readonly editor: AccountEditorState | null;
  readonly busy: boolean;
  readonly onSubmit: (params: {
    readonly mode: 'add' | 'edit';
    readonly replace: boolean;
    readonly startAfterAdd: boolean;
    readonly id: string;
    readonly instanceId?: string;
    readonly values: Record<string, string>;
  }) => Promise<void>;
}

function unmasked(raw: string | undefined): string {
  const value = (raw ?? '').trim();
  return value === '••••••' ? '' : value;
}

export function AccountDialog({
  open,
  onOpenChange,
  defaults,
  editor,
  busy,
  onSubmit,
}: AccountDialogProps) {
  const { locale, t } = useLocale(DIALOG_DICT);

  const [id, setId] = useState('');
  const [appId, setAppId] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [path, setPath] = useState('/wechat/webhook');
  const [token, setToken] = useState('');
  const [encryptMode, setEncryptMode] = useState<WechatMpEncryptMode>('plain');
  const [encodingAESKey, setEncodingAESKey] = useState('');
  const [replyMode, setReplyMode] = useState<WechatMpReplyMode>('passive');
  const [passiveReplyTimeoutMs, setPassiveReplyTimeoutMs] = useState('4500');
  const [commandPrefix, setCommandPrefix] = useState('');
  const [startAfterAdd, setStartAfterAdd] = useState(true);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !editor) return;
    const vals = editor.values;
    setId(editor.id);
    setAppId(unmasked(vals.appId));
    setAppSecret('');
    setPath(normalizeWebhookPathClient(vals.path || defaults.path));
    setToken('');
    const initialMode: WechatMpEncryptMode =
      vals.encryptMode === 'compatible' || vals.encryptMode === 'secure'
        ? vals.encryptMode
        : vals.encryptMode === 'plain'
          ? 'plain'
          : vals.encrypt === 'true'
            ? 'compatible'
            : defaults.encryptMode;
    setEncryptMode(initialMode);
    setEncodingAESKey('');
    setReplyMode(vals.replyMode === 'customer_service' ? 'customer_service' : defaults.replyMode);
    setPassiveReplyTimeoutMs(vals.passiveReplyTimeoutMs || String(defaults.passiveReplyTimeoutMs));
    setCommandPrefix(vals.commandPrefix ?? '');
    setStartAfterAdd(true);
    setSubmitError(null);
    setCopiedField(null);
  }, [open, editor, defaults]);

  const liveWebhookUrl = useMemo(() => buildWebhookCallbackUrl(path), [path]);

  const isEdit = editor?.mode === 'edit';
  const needsReplace = Boolean(
    isEdit &&
      editor &&
      (id.trim() !== (editor.originalId ?? editor.id) ||
        (appId.trim().length > 0 && appId.trim() !== (editor.originalAppId ?? '')) ||
        appSecret.trim().length > 0),
  );

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyText(text);
    if (ok) {
      setCopiedField(key);
      setTimeout(() => setCopiedField((prev) => (prev === key ? null : prev)), 2500);
    }
  };

  const handleGenerateToken = () => {
    try {
      setToken(generateVerificationToken(locale));
      setSubmitError(null);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleGenerateAesKey = () => {
    try {
      setEncodingAESKey(generateEncodingAESKey(locale));
      setSubmitError(null);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSave = async () => {
    const trimmedId = id.trim();
    const trimmedAppId = appId.trim();
    const trimmedSecret = appSecret.trim();
    const trimmedToken = token.trim();
    const trimmedAesKey = encodingAESKey.trim();
    const normalizedPath = normalizeWebhookPathClient(path);
    const timeoutNum = Number(passiveReplyTimeoutMs.trim() || String(defaults.passiveReplyTimeoutMs));

    if (!trimmedId) {
      setSubmitError(t('请填写账号标识 (Endpoint ID)。'));
      return;
    }
    if ((!isEdit || needsReplace) && !trimmedAppId) {
      setSubmitError(t('请填写公众号 AppID。'));
      return;
    }
    if ((!isEdit || needsReplace) && !trimmedSecret) {
      setSubmitError(t('创建或替换账号时必须填写 AppSecret。'));
      return;
    }
    if ((!isEdit || needsReplace) && !trimmedToken) {
      setSubmitError(t('创建或替换账号时必须填写服务器配置 Token。'));
      return;
    }
    if (encryptMode !== 'plain') {
      if ((!isEdit || needsReplace) && !trimmedAesKey) {
        setSubmitError(t('兼容/安全模式创建或替换账号时必须填写 EncodingAESKey。'));
        return;
      }
      if (trimmedAesKey && !/^[A-Za-z0-9]{43}$/u.test(trimmedAesKey)) {
        setSubmitError(t('EncodingAESKey 必须为 43 位字母或数字（当前 {0} 位）。', trimmedAesKey.length));
        return;
      }
    }
    if (!Number.isFinite(timeoutNum) || timeoutNum < 500 || timeoutNum > 5000) {
      setSubmitError(t('被动回复超时时间必须为 500–5000 之间的毫秒数。'));
      return;
    }

    const values: Record<string, string> = {
      path: normalizedPath,
      encryptMode,
      encrypt: encryptMode === 'plain' ? 'false' : 'true',
      replyMode,
      passiveReplyTimeoutMs: String(Math.floor(timeoutNum)),
      commandPrefix,
    };
    if (trimmedAppId) values.appId = trimmedAppId;
    if (trimmedSecret) values.appSecret = trimmedSecret;
    if (trimmedToken) values.token = trimmedToken;
    if (trimmedAesKey) values.encodingAESKey = trimmedAesKey;

    setSubmitError(null);
    try {
      await onSubmit({
        mode: editor?.mode ?? 'add',
        replace: needsReplace,
        startAfterAdd,
        id: trimmedId,
        ...(editor?.instanceId ? { instanceId: editor.instanceId } : {}),
        values,
      });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {isEdit ? t('编辑微信公众号配置') : t('接入微信公众号账号')}
          </DialogTitle>
          <DialogDescription>
            {isEdit
              ? t('更新路径、加解密或回复模式；修改账号标识、AppID 或 AppSecret 将自动通过「替换账号」重建实例。')
              : t('填写微信公众号开发凭证、Webhook 回调路径与加解密配置；支持一键生成合规 Token 与 43 位 EncodingAESKey。')}
          </DialogDescription>
        </DialogHeader>

        <ContentStack gap="stack">
          {submitError && (
            <Alert variant="destructive">
              <AlertDescription>{submitError}</AlertDescription>
            </Alert>
          )}

          {needsReplace && (
            <Alert variant="warning">
              <AlertDescription>
                {t('提示：更改了 Account ID、AppID 或 AppSecret，保存时将执行「替换账号」（endpoint-replace），请同时补全所有必填凭证。')}
              </AlertDescription>
            </Alert>
          )}

          <Grid min="14rem">
            <FormField label={t('账号标识 (Endpoint ID)')} htmlFor="wx-endpoint-id" required>
              <Input
                id="wx-endpoint-id"
                value={id}
                disabled={busy}
                placeholder={t('本地账号名称，例如 wechat-mp-main')}
                onChange={(e) => setId(e.target.value)}
              />
            </FormField>

            <FormField label={t('公众号 AppID')} htmlFor="wx-app-id" required={!isEdit || needsReplace}>
              <Input
                id="wx-app-id"
                value={appId}
                disabled={busy}
                placeholder={
                  isEdit && !editor?.originalAppId
                    ? t('留空保留已存储 AppID；填写新值将触发替换账号')
                    : 'wx1234567890abcdef'
                }
                onChange={(e) => setAppId(e.target.value)}
              />
            </FormField>

            <FormField label={t('公众号 AppSecret')} htmlFor="wx-app-secret" required={!isEdit || needsReplace}>
              <Input
                id="wx-app-secret"
                type="password"
                autoComplete="new-password"
                value={appSecret}
                disabled={busy}
                placeholder={
                  isEdit
                    ? t('留空保留已存储密钥；填写新值将触发替换账号')
                    : t('微信公众平台「开发者密码 (AppSecret)」')
                }
                onChange={(e) => setAppSecret(e.target.value)}
              />
            </FormField>

            <FormField label={t('Webhook 回调路径')} htmlFor="wx-webhook-path">
              <Input
                id="wx-webhook-path"
                value={path}
                disabled={busy}
                placeholder="/wechat/webhook"
                onChange={(e) => setPath(e.target.value)}
              />
            </FormField>
          </Grid>

          <div className="wx-webhook-box">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              <WebhookIcon />
              <span className="text-sm text-muted-foreground">
                {t('实时预览完整 URL（填写到微信公众平台「服务器地址 URL」）')}
              </span>
              <CodeText className="break-all">{liveWebhookUrl}</CodeText>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void handleCopy('url', liveWebhookUrl)}
            >
              {copiedField === 'url' ? <CheckIcon /> : <CopyIcon />}
              {copiedField === 'url' ? t('已复制') : t('复制 URL')}
            </Button>
          </div>

          <FormField label={t('服务器配置 Token')} htmlFor="wx-token" required={!isEdit || needsReplace}>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id="wx-token"
                className="min-w-0 flex-1"
                value={token}
                disabled={busy}
                placeholder={isEdit ? t('留空保留已存储 Token') : '3-32 位英文或数字'}
                onChange={(e) => setToken(e.target.value)}
              />
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={handleGenerateToken}>
                <SparklesIcon />
                {t('生成 32 位随机 Token')}
              </Button>
              {token && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleCopy('token', token)}
                >
                  {copiedField === 'token' ? <CheckIcon /> : <CopyIcon />}
                  {copiedField === 'token' ? t('已复制') : t('复制')}
                </Button>
              )}
            </div>
          </FormField>

          <Grid min="14rem">
            <FormField label={t('消息加解密模式')} htmlFor="wx-encrypt-mode">
              <SelectField
                id="wx-encrypt-mode"
                value={encryptMode}
                disabled={busy}
                onValueChange={(value) => {
                  if (value === 'plain' || value === 'compatible' || value === 'secure') {
                    setEncryptMode(value);
                  }
                }}
                options={[
                  { value: 'plain', label: t('明文模式 (plain)') },
                  { value: 'compatible', label: t('兼容模式 (compatible)') },
                  { value: 'secure', label: t('安全模式 (secure)') },
                ]}
              />
            </FormField>

            <FormField label={t('消息回复模式')} htmlFor="wx-reply-mode">
              <SelectField
                id="wx-reply-mode"
                value={replyMode}
                disabled={busy}
                onValueChange={(value) => {
                  if (value === 'passive' || value === 'customer_service') {
                    setReplyMode(value);
                  }
                }}
                options={[
                  { value: 'passive', label: t('被动回复 XML (passive)') },
                  { value: 'customer_service', label: t('客服消息 API (customer_service)') },
                ]}
              />
            </FormField>
          </Grid>

          <FormField
            label={
              <span className="inline-flex items-center gap-2">
                <span>{t('EncodingAESKey（43 位字母数字）')}</span>
                <Badge variant={encodingAESKey.length === 43 ? 'default' : 'secondary'}>
                  {encodingAESKey.length}/43
                </Badge>
              </span>
            }
            htmlFor="wx-aes-key"
            required={encryptMode !== 'plain' && (!isEdit || needsReplace)}
          >
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id="wx-aes-key"
                className="min-w-0 flex-1"
                value={encodingAESKey}
                disabled={busy}
                placeholder={isEdit ? t('留空保留已存储 EncodingAESKey') : t('43 位字母数字加解密密钥')}
                onChange={(e) => setEncodingAESKey(e.target.value)}
              />
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={handleGenerateAesKey}>
                <KeyRoundIcon />
                {t('生成 43 位密钥')}
              </Button>
              {encodingAESKey && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleCopy('aes', encodingAESKey)}
                >
                  {copiedField === 'aes' ? <CheckIcon /> : <CopyIcon />}
                  {copiedField === 'aes' ? t('已复制') : t('复制')}
                </Button>
              )}
            </div>
          </FormField>

          <Grid min="14rem">
            <FormField label={t('被动回复超时（毫秒）')} htmlFor="wx-timeout-ms">
              <Input
                id="wx-timeout-ms"
                type="number"
                value={passiveReplyTimeoutMs}
                disabled={busy}
                onChange={(e) => setPassiveReplyTimeoutMs(e.target.value)}
              />
            </FormField>

            <FormField label={t('命令前缀')} htmlFor="wx-command-prefix">
              <Input
                id="wx-command-prefix"
                value={commandPrefix}
                disabled={busy}
                placeholder={t('留空表示不限前缀（例如 /、#）')}
                onChange={(e) => setCommandPrefix(e.target.value)}
              />
            </FormField>
          </Grid>

          {!isEdit && (
            <div className="flex items-center justify-between gap-4 rounded-md border p-3">
              <span className="text-sm">{t('保存后立即启动该公众号账号')}</span>
              <Switch
                checked={startAfterAdd}
                disabled={busy}
                aria-label={t('保存后立即启动该公众号账号')}
                onCheckedChange={setStartAfterAdd}
              />
            </div>
          )}
        </ContentStack>

        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            {t('取消')}
          </Button>
          <Button type="button" disabled={busy} onClick={() => void handleSave()}>
            {needsReplace
              ? t('替换账号并保存')
              : isEdit
                ? t('保存更新')
                : t('创建并保存')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
