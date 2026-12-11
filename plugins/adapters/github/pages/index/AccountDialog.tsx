import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Chip,
  CodeText,
  ContentStack,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Disclosure,
  ErrorAlert,
  FormField,
  Grid,
  Input,
  Textarea,
} from '@zhin.js/console-ui';
import {
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  KeyRoundIcon,
  PlusIcon,
  ShieldCheckIcon,
  SparklesIcon,
  UploadIcon,
  WebhookIcon,
} from './icons.js';
import { pickFieldText, pickText } from './i18n.js';
import {
  buildWebhookCallbackUrl,
  callPluginRpc,
  copyText,
  describeConsoleError,
  generateWebhookSecret,
} from './rpc.js';
import type {
  AdapterConsoleFieldView,
  AdapterConsoleRuntimeView,
  VerifyAppResult,
  WorkbenchLocale,
} from './types.js';

export interface AccountDialogEditorState {
  mode: 'add' | 'edit';
  instanceId?: string;
  originalId?: string;
  originalValues?: Record<string, string>;
  values: Record<string, string>;
  id: string;
}

interface AccountDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  locale: WorkbenchLocale;
  pluginId: string;
  fields: readonly AdapterConsoleFieldView[];
  runtime?: AdapterConsoleRuntimeView;
  defaults: {
    host: string | null;
    webhookPath: string;
    workspaceRoot: string;
    botLogin: string | null;
    autoReplyRepos: string[];
  };
  initialState: AccountDialogEditorState | null;
  busy: boolean;
  onSubmit: (params: {
    mode: 'add' | 'edit';
    replace: boolean;
    startAfterAdd: boolean;
    id: string;
    instanceId?: string;
    values: Record<string, string>;
  }) => Promise<void>;
}

function parseRepoTokens(raw: string): string[] {
  return raw
    .split(/[\s,;]+/u)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function AccountDialog({
  open,
  onOpenChange,
  locale,
  pluginId,
  fields,
  runtime,
  defaults,
  initialState,
  busy,
  onSubmit,
}: AccountDialogProps) {
  const [accountId, setAccountId] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [repoInput, setRepoInput] = useState('');
  const [showWebhookSecret, setShowWebhookSecret] = useState(false);
  const [pemFileName, setPemFileName] = useState<string | null>(null);
  const [draggingPem, setDraggingPem] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<VerifyAppResult | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const safeFields = useMemo(() => (Array.isArray(fields) ? fields : []), [fields]);
  const fieldMap = useMemo(
    () => new Map(safeFields.map((field) => [field.key, field])),
    [safeFields],
  );

  useEffect(() => {
    if (!open || !initialState) return;
    setAccountId(initialState.id);
    setValues({ ...initialState.values });
    setRepoInput('');
    setShowWebhookSecret(false);
    setPemFileName(null);
    setDraggingPem(false);
    setCopiedUrl(false);
    setCopiedSecret(false);
    setVerifying(false);
    setVerifyResult(null);
    setVerifyError(null);
    setFormError(null);
  }, [open, initialState]);

  const mode = initialState?.mode ?? 'add';
  const originalValues = initialState?.originalValues ?? {};

  const identityChanged = useMemo(() => {
    if (mode !== 'edit' || !initialState || !runtime) return false;
    if (accountId.trim() !== (initialState.originalId ?? '')) return true;
    const identityFields = Array.isArray(runtime.identityFields) ? runtime.identityFields : [];
    return identityFields.some((key) => {
      if (key === 'id') return false;
      return (values[key] ?? '') !== (originalValues[key] ?? '');
    });
  }, [mode, initialState, runtime, accountId, values, originalValues]);

  const setField = (key: string, nextValue: string) => {
    setValues((prev) => ({ ...prev, [key]: nextValue }));
  };

  const fieldLabel = (key: string, fallbackZh: string, fallbackEn: string) => {
    const field = fieldMap.get(key);
    return pickFieldText(locale, field?.label, field?.labelI18n) ?? pickText(locale, fallbackZh, fallbackEn);
  };

  const fieldDesc = (key: string, fallbackZh: string, fallbackEn: string) => {
    const field = fieldMap.get(key);
    return pickFieldText(locale, field?.description, field?.descriptionI18n) ?? pickText(locale, fallbackZh, fallbackEn);
  };

  const fieldPlaceholder = (key: string, fallback: string) => {
    const field = fieldMap.get(key);
    return pickFieldText(locale, field?.placeholder, field?.placeholderI18n) ?? fallback;
  };

  const effectiveHost = (values.host ?? '').trim();
  const githubCreateAppUrl = effectiveHost
    ? `https://${effectiveHost}/settings/apps/new`
    : 'https://github.com/settings/apps/new';
  const previewWebhookUrl = buildWebhookCallbackUrl(values.webhook_path || defaults.webhookPath);

  const repoChips = useMemo(
    () => parseRepoTokens(values.auto_reply_repos ?? ''),
    [values.auto_reply_repos],
  );

  const discoveredRepos = useMemo(() => {
    if (!Array.isArray(verifyResult?.installations)) return [];
    const seen = new Set<string>();
    const list: string[] = [];
    for (const inst of verifyResult.installations) {
      for (const repo of Array.isArray(inst.repos) ? inst.repos : []) {
        if (!seen.has(repo.fullName)) {
          seen.add(repo.fullName);
          list.push(repo.fullName);
        }
      }
    }
    return list;
  }, [verifyResult]);

  const addRepoChip = (candidate: string) => {
    const cleaned = candidate.trim();
    if (!cleaned) return;
    if (repoChips.includes(cleaned)) return;
    setField('auto_reply_repos', [...repoChips, cleaned].join(', '));
  };

  const removeRepoChip = (target: string) => {
    setField(
      'auto_reply_repos',
      repoChips.filter((item) => item !== target).join(', '),
    );
  };

  const loadPemFile = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      if (!content.trim()) {
        setFormError(pickText(locale, '选择的私钥文件为空，请检查文件内容', 'Selected key file is empty'));
        return;
      }
      setField('private_key', content.trim());
      setPemFileName(file.name);
      setFormError(null);
    };
    reader.onerror = () => {
      setFormError(pickText(locale, '读取 .pem 私钥文件失败', 'Failed to read .pem key file'));
    };
    reader.readAsText(file);
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    loadPemFile(event.target.files?.[0]);
    event.target.value = '';
  };

  const handleDropPem = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDraggingPem(false);
    loadPemFile(event.dataTransfer.files?.[0]);
  };

  const handleCopyUrl = async () => {
    if (await copyText(previewWebhookUrl)) {
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    }
  };

  const handleCopySecret = async () => {
    const secret = (values.webhook_secret ?? '').trim();
    if (!secret || secret === '••••••') return;
    if (await copyText(secret)) {
      setCopiedSecret(true);
      setTimeout(() => setCopiedSecret(false), 2000);
    }
  };

  const handleVerifyApp = async () => {
    setVerifying(true);
    setVerifyError(null);
    setVerifyResult(null);
    try {
      const appIdInput = (values.app_id ?? '').trim();
      const privateKeyInput = (values.private_key ?? '').trim();
      const result = await callPluginRpc<VerifyAppResult>(pluginId, 'verify-app', {
        ...(mode === 'edit' && initialState?.originalId ? { endpointId: initialState.originalId } : {}),
        ...(appIdInput && appIdInput !== '••••••' ? { app_id: appIdInput } : {}),
        ...(privateKeyInput && privateKeyInput !== '••••••' ? { private_key: privateKeyInput } : {}),
        host: (values.host ?? '').trim(),
      });
      setVerifyResult(result);
      if (result.ok && result.botLogin && !(values.bot_login ?? '').trim()) {
        setField('bot_login', result.botLogin);
      }
    } catch (error) {
      setVerifyError(describeConsoleError(error, locale, pickText(locale, '验证 App 凭据', 'Verify App')));
    } finally {
      setVerifying(false);
    }
  };

  const handleSubmit = async (startAfterAdd: boolean) => {
    const cleanId = accountId.trim();
    if (!cleanId) {
      setFormError(pickText(locale, '请填写账号 ID（如 github-main）', 'Account ID is required'));
      return;
    }

    const appId = (values.app_id ?? '').trim();
    const privateKey = (values.private_key ?? '').trim();
    if (!appId || ((mode === 'add' || identityChanged) && appId === '••••••')) {
      setFormError(
        pickText(
          locale,
          identityChanged && appId === '••••••'
            ? '修改账号标识 / Host 需要重新提供 GitHub App ID'
            : '请填写 GitHub App ID',
          identityChanged && appId === '••••••'
            ? 'GitHub App ID must be re-entered when changing identity fields'
            : 'GitHub App ID is required',
        ),
      );
      return;
    }

    const mustHavePrivateKey = mode === 'add' || identityChanged;
    if (mustHavePrivateKey && (!privateKey || privateKey === '••••••')) {
      setFormError(
        pickText(
          locale,
          identityChanged
            ? '修改账号标识 / App ID / Host 需要重新提供 Private Key'
            : '请上传或粘贴 GitHub App Private Key (.pem)',
          identityChanged
            ? 'Private Key must be re-entered when changing identity fields'
            : 'Please upload or paste the GitHub App Private Key (.pem)',
        ),
      );
      return;
    }

    const payloadValues: Record<string, string> = {};
    if (mode === 'add' || identityChanged) {
      for (const field of safeFields) {
        if (field.key === 'id') continue;
        const val = values[field.key] ?? '';
        const cleaned = field.key === 'commandPrefix'
          ? (val.trim() === '' ? '' : val)
          : val.trim();
        if (!cleaned && field.key !== 'commandPrefix') continue;
        if (cleaned === '••••••') continue;
        payloadValues[field.key] = cleaned;
      }
    } else {
      const mutable = new Set(Array.isArray(runtime?.mutableFields) ? runtime.mutableFields : []);
      for (const field of safeFields) {
        if (field.key === 'id' || (mutable.size > 0 && !mutable.has(field.key))) continue;
        const val = values[field.key] ?? '';
        const orig = originalValues[field.key] ?? '';
        if ((field.secret || field.env) && (!val.trim() || val.trim() === '••••••')) {
          continue;
        }
        if (val !== orig) {
          payloadValues[field.key] = val;
        }
      }
    }

    setFormError(null);
    await onSubmit({
      mode,
      replace: identityChanged,
      startAfterAdd,
      id: cleanId,
      instanceId: initialState?.instanceId,
      values: payloadValues,
    });
  };

  const pemLines = (values.private_key ?? '').trim()
    ? (values.private_key ?? '').trim().split(/\r?\n/u).length
    : 0;
  const hasSavedSecretPlaceholder = mode === 'edit' && !(values.private_key ?? '').trim();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {mode === 'add'
              ? pickText(locale, '接入 GitHub App 机器人', 'Connect GitHub App Bot')
              : pickText(locale, `配置账号：${initialState?.originalId ?? accountId}`, `Configure ${initialState?.originalId ?? accountId}`)}
          </DialogTitle>
          <DialogDescription>
            {pickText(
              locale,
              '直接在工作台内完成 App ID、.pem 私钥验证、Webhook 回调地址复制与仓库自动化规则配置。',
              'Configure App ID, upload/verify .pem private key, copy the Webhook URL, and set workspace policies.',
            )}
          </DialogDescription>
        </DialogHeader>

        <ContentStack gap="stack">
          {mode === 'add' ? (
            <div className="gh-hero-surface">
              <ContentStack gap="tight">
                <ContentStack direction="row" align="center" justify="between">
                  <Badge variant="info">{pickText(locale, '3 步完成 GitHub App 接入', '3-Step App Onboarding')}</Badge>
                  <Button asChild variant="outline" size="sm">
                    <a href={githubCreateAppUrl} target="_blank" rel="noreferrer">
                      <ExternalLinkIcon />
                      {pickText(locale, '前往 GitHub 创建 App', 'Create App on GitHub')}
                    </a>
                  </Button>
                </ContentStack>
                <p className="text-label text-muted-foreground">
                  {pickText(
                    locale,
                    '① 在 GitHub 生成 App ID 与 .pem 私钥并安装到目标仓库 → ② 上传私钥并点「验证凭据」→ ③ 把下方 Webhook Payload URL 与 Secret 填回 GitHub App 设置。',
                    '1. Create App & download .pem key, install to repos → 2. Upload key & verify → 3. Paste Webhook URL & secret into GitHub App settings.',
                  )}
                </p>
              </ContentStack>
            </div>
          ) : null}

          {identityChanged ? (
            <Alert variant="warning">
              <AlertDescription>
                {pickText(
                  locale,
                  '检测到账号 ID、App ID 或 Host 变更：保存将执行身份替换（endpoint-replace），需要提供完整的 Private Key。',
                  'Changing Account ID, App ID, or Host replaces the account identity and requires re-entering the Private Key.',
                )}
              </AlertDescription>
            </Alert>
          ) : null}

          <Grid min="13rem">
            <FormField
              label={pickText(locale, '账号 ID', 'Account ID')}
              required
              hint={pickText(locale, '用于在系统内区分多个 GitHub App 实例', 'Unique endpoint identifier')}
              htmlFor="gh-acc-id"
            >
              <Input
                id="gh-acc-id"
                value={accountId}
                disabled={busy}
                placeholder="github-main"
                onChange={(e) => setAccountId(e.target.value)}
              />
            </FormField>

            <FormField
              label={fieldLabel('app_id', 'App ID', 'App ID')}
              required
              hint={fieldDesc('app_id', 'GitHub App 设置页中的数字 ID', 'Numeric GitHub App ID')}
              htmlFor="gh-acc-app-id"
            >
              <Input
                id="gh-acc-app-id"
                value={values.app_id ?? ''}
                disabled={busy}
                placeholder={fieldPlaceholder('app_id', '123456')}
                onChange={(e) => setField('app_id', e.target.value)}
              />
            </FormField>

            <FormField
              label={fieldLabel('host', 'Enterprise Host', 'Enterprise Host')}
              hint={fieldDesc('host', '公有 GitHub 留空即可', 'Leave blank for github.com')}
              htmlFor="gh-acc-host"
            >
              <Input
                id="gh-acc-host"
                value={values.host ?? ''}
                disabled={busy}
                placeholder={fieldPlaceholder('host', 'github.example.com')}
                onChange={(e) => setField('host', e.target.value)}
              />
            </FormField>

            <FormField
              label={fieldLabel('bot_login', 'Bot 登录名', 'Bot Login')}
              hint={fieldDesc('bot_login', '用于避免机器人自己回复自己；验证 App 后可自动填充', 'Used to filter bot self-messages')}
              htmlFor="gh-acc-bot-login"
            >
              <Input
                id="gh-acc-bot-login"
                value={values.bot_login ?? ''}
                disabled={busy}
                placeholder={fieldPlaceholder('bot_login', 'my-zhin-bot[bot]')}
                onChange={(e) => setField('bot_login', e.target.value)}
              />
            </FormField>
          </Grid>

          <FormField
            label={fieldLabel('private_key', 'Private Key (.pem)', 'Private Key (.pem)')}
            required={mode === 'add' || identityChanged}
            hint={
              pemFileName
                ? pickText(locale, `已导入文件：${pemFileName}（${pemLines} 行）`, `Loaded file: ${pemFileName} (${pemLines} lines)`)
                : pemLines > 0
                  ? pickText(locale, `已填入私钥内容（${pemLines} 行）`, `Private key provided (${pemLines} lines)`)
                  : hasSavedSecretPlaceholder
                    ? pickText(locale, '已配置密钥；留空表示沿用现有私钥，如需轮换请上传或粘贴新密钥', 'Existing secret preserved if left blank')
                    : fieldDesc('private_key', '支持拖拽上传 .pem 文件、直接粘贴 PEM 全文或填写私钥路径', 'Drop .pem file or paste PEM content')
            }
            htmlFor="gh-acc-private-key"
          >
            <div
              className="gh-dropzone"
              data-drag={draggingPem ? 'true' : undefined}
              onDragOver={(e) => {
                e.preventDefault();
                setDraggingPem(true);
              }}
              onDragLeave={() => setDraggingPem(false)}
              onDrop={handleDropPem}
            >
              <ContentStack gap="tight">
                <ContentStack direction="row" align="center" justify="between">
                  <ContentStack direction="row" align="center" gap="tight">
                    <KeyRoundIcon className="size-4 text-primary" />
                    <span className="text-label text-muted-foreground">
                      {pickText(locale, '拖拽 .pem 私钥文件到此处，或手动选择 / 粘贴', 'Drop .pem file here, browse, or paste below')}
                    </span>
                  </ContentStack>
                  <ContentStack direction="row" gap="tight">
                    <Input
                      ref={fileInputRef}
                      type="file"
                      accept=".pem,.key,.txt,application/x-pem-file,text/plain"
                      className="sr-only"
                      onChange={handleFileChange}
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <UploadIcon />
                      {pickText(locale, '选择 .pem 文件', 'Upload .pem')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      loading={verifying}
                      onClick={() => void handleVerifyApp()}
                    >
                      <ShieldCheckIcon />
                      {pickText(locale, '验证 App 凭据', 'Verify Credentials')}
                    </Button>
                  </ContentStack>
                </ContentStack>

                <Textarea
                  id="gh-acc-private-key"
                  value={values.private_key ?? ''}
                  disabled={busy}
                  rows={4}
                  placeholder={
                    hasSavedSecretPlaceholder
                      ? '••••••（留空则沿用已保存私钥）'
                      : '-----BEGIN RSA PRIVATE KEY-----\n...\n-----END RSA PRIVATE KEY-----'
                  }
                  onChange={(e) => {
                    setPemFileName(null);
                    setField('private_key', e.target.value);
                  }}
                />
              </ContentStack>
            </div>
          </FormField>

          {verifyError ? <ErrorAlert error={verifyError} /> : null}

          {verifyResult ? (
            <Alert variant={verifyResult.ok ? 'success' : 'destructive'}>
              <AlertDescription className="w-full">
                <ContentStack gap="tight">
                  <ContentStack direction="row" align="center" justify="between">
                    <span>{verifyResult.message}</span>
                    {verifyResult.botLogin && (values.bot_login ?? '').trim() !== verifyResult.botLogin ? (
                      <Button
                        type="button"
                        variant="white"
                        size="sm"
                        onClick={() => setField('bot_login', verifyResult.botLogin ?? '')}
                      >
                        {pickText(locale, `填充 ${verifyResult.botLogin}`, `Use ${verifyResult.botLogin}`)}
                      </Button>
                    ) : null}
                  </ContentStack>
                  {verifyResult.ok && verifyResult.rateLimit ? (
                    <span className="text-label">
                      API Rate Limit: {verifyResult.rateLimit.remaining} / {verifyResult.rateLimit.limit}
                    </span>
                  ) : null}
                </ContentStack>
              </AlertDescription>
            </Alert>
          ) : null}

          <Grid min="13rem">
            <FormField
              label={fieldLabel('webhook_path', 'Webhook 路由路径', 'Webhook Path')}
              hint={fieldDesc('webhook_path', 'HttpHost 挂载的接收路径', 'HTTP route path on HttpHost')}
              htmlFor="gh-acc-webhook-path"
            >
              <Input
                id="gh-acc-webhook-path"
                value={values.webhook_path ?? ''}
                disabled={busy}
                placeholder={defaults.webhookPath || '/webhooks/github'}
                onChange={(e) => setField('webhook_path', e.target.value)}
              />
            </FormField>

            <FormField
              label={fieldLabel('webhook_secret', 'Webhook Secret', 'Webhook Secret')}
              hint={
                mode === 'edit' && !(values.webhook_secret ?? '').trim()
                  ? pickText(locale, '留空表示保持原有 Secret（或仅用 API 模式不收 Webhook）', 'Leave blank to keep existing secret')
                  : fieldDesc('webhook_secret', '用于 HMAC-SHA256 验签；留空则仅作 API 客户端', 'HMAC-SHA256 secret')
              }
              htmlFor="gh-acc-webhook-secret"
            >
              <ContentStack direction="row" gap="tight" align="center">
                <Input
                  id="gh-acc-webhook-secret"
                  type={showWebhookSecret ? 'text' : 'password'}
                  autoComplete="off"
                  value={values.webhook_secret ?? ''}
                  disabled={busy}
                  placeholder={mode === 'edit' ? '••••••' : 'whsec_...'}
                  onChange={(e) => setField('webhook_secret', e.target.value)}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    try {
                      setField('webhook_secret', generateWebhookSecret(locale));
                      setFormError(null);
                    } catch (err) {
                      setFormError(
                        describeConsoleError(
                          err,
                          locale,
                          pickText(locale, '生成 Webhook Secret', 'Generate Webhook Secret'),
                        ),
                      );
                    }
                  }}
                >
                  <SparklesIcon />
                  {pickText(locale, '生成', 'Generate')}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => setShowWebhookSecret((prev) => !prev)}
                >
                  {showWebhookSecret ? pickText(locale, '隐藏', 'Hide') : pickText(locale, '显示', 'Show')}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={!(values.webhook_secret ?? '').trim() || (values.webhook_secret ?? '').trim() === '••••••'}
                  onClick={() => void handleCopySecret()}
                >
                  {copiedSecret ? <CheckIcon /> : <CopyIcon />}
                </Button>
              </ContentStack>
            </FormField>
          </Grid>

          <div className="gh-url-box">
            <ContentStack gap="tight">
              <ContentStack direction="row" align="center" gap="tight">
                <WebhookIcon className="size-4 text-primary" />
                <span className="text-label font-medium">
                  {pickText(locale, 'GitHub Webhook Payload URL 实时预览', 'Live Webhook Payload URL Preview')}
                </span>
              </ContentStack>
              <CodeText className="gh-mono-break">{previewWebhookUrl}</CodeText>
            </ContentStack>
            <Button type="button" variant="secondary" size="sm" onClick={() => void handleCopyUrl()}>
              {copiedUrl ? <CheckIcon /> : <CopyIcon />}
              {copiedUrl ? pickText(locale, '已复制', 'Copied') : pickText(locale, '复制回调地址', 'Copy URL')}
            </Button>
          </div>

          <Disclosure
            summary={pickText(locale, '高级运行选项：自动回复仓库、工作区目录与命令前缀', 'Advanced: Auto-Reply Repos, Workspace & Prefix')}
            defaultOpen={Boolean((values.auto_reply_repos ?? '').trim() || (values.workspace_root ?? '').trim() || (values.commandPrefix ?? '').trim())}
          >
            <ContentStack gap="stack">
              <FormField
                label={fieldLabel('auto_reply_repos', '自动回复仓库列表', 'Auto-Reply Repos')}
                hint={fieldDesc('auto_reply_repos', '添加允许自动唤醒处理的仓库（支持 * 通配所有）', 'Repos for automatic bot handling')}
                htmlFor="gh-acc-auto-repos"
              >
                <ContentStack gap="tight">
                  <ContentStack direction="row" gap="tight" align="center">
                    <Input
                      id="gh-acc-auto-repos"
                      value={repoInput}
                      disabled={busy}
                      placeholder="owner/repo"
                      onChange={(e) => setRepoInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addRepoChip(repoInput);
                          setRepoInput('');
                        }
                      }}
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={busy || !repoInput.trim()}
                      onClick={() => {
                        addRepoChip(repoInput);
                        setRepoInput('');
                      }}
                    >
                      <PlusIcon />
                      {pickText(locale, '添加仓库', 'Add')}
                    </Button>
                  </ContentStack>

                  {repoChips.length > 0 ? (
                    <div className="gh-chip-wrap">
                      {repoChips.map((repo) => (
                        <Chip key={repo} pressed onClick={() => removeRepoChip(repo)}>
                          {repo} ×
                        </Chip>
                      ))}
                    </div>
                  ) : null}

                  {discoveredRepos.length > 0 ? (
                    <ContentStack gap="tight">
                      <span className="text-label text-muted-foreground">
                        {pickText(locale, '从本次验证发现的授权仓库点选：', 'Pick from verified Installation repos:')}
                      </span>
                      <div className="gh-chip-wrap">
                        {discoveredRepos.slice(0, 12).map((repo) => {
                          const active = repoChips.includes(repo);
                          return (
                            <Chip
                              key={repo}
                              pressed={active}
                              tone={active ? undefined : 4}
                              onClick={() => (active ? removeRepoChip(repo) : addRepoChip(repo))}
                            >
                              {repo}
                            </Chip>
                          );
                        })}
                      </div>
                    </ContentStack>
                  ) : null}
                </ContentStack>
              </FormField>

              <Grid min="13rem">
                <FormField
                  label={fieldLabel('workspace_root', 'Git 工作区根目录', 'Workspace Root')}
                  hint={fieldDesc('workspace_root', '仓库克隆与分支托管目录', 'Managed clone directory')}
                  htmlFor="gh-acc-workspace-root"
                >
                  <Input
                    id="gh-acc-workspace-root"
                    value={values.workspace_root ?? ''}
                    disabled={busy}
                    placeholder={defaults.workspaceRoot}
                    onChange={(e) => setField('workspace_root', e.target.value)}
                  />
                </FormField>

                <FormField
                  label={fieldLabel('commandPrefix', '命令前缀', 'Command Prefix')}
                  hint={pickText(locale, '例如 # 或 !（留空由网关默认决定）', 'Optional command trigger prefix')}
                  htmlFor="gh-acc-cmd-prefix"
                >
                  <Input
                    id="gh-acc-cmd-prefix"
                    value={values.commandPrefix ?? ''}
                    disabled={busy}
                    placeholder="#"
                    onChange={(e) => setField('commandPrefix', e.target.value)}
                  />
                </FormField>
              </Grid>
            </ContentStack>
          </Disclosure>

          {formError ? <ErrorAlert error={formError} /> : null}
        </ContentStack>

        <DialogFooter>
          <Button type="button" variant="secondary" disabled={busy} onClick={() => onOpenChange(false)}>
            {pickText(locale, '取消', 'Cancel')}
          </Button>
          {mode === 'add' ? (
            <>
              <Button type="button" variant="outline" disabled={busy} onClick={() => void handleSubmit(false)}>
                {pickText(locale, '仅保存配置', 'Save Only')}
              </Button>
              <Button type="button" variant="primary" loading={busy} onClick={() => void handleSubmit(true)}>
                {pickText(locale, '保存并立即启动', 'Save & Start')}
              </Button>
            </>
          ) : (
            <Button type="button" variant="primary" loading={busy} onClick={() => void handleSubmit(false)}>
              {identityChanged
                ? pickText(locale, '替换身份并保存', 'Replace & Save')
                : pickText(locale, '保存更改', 'Save Changes')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
