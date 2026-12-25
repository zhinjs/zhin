import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { Check, Copy, Eye, EyeOff, KeyRound, ShieldAlert, Sparkles } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  Button,
  CodeText,
  ContentStack,
  FormField,
  Grid,
  Input,
  Segmented,
  WorkbenchDrawer,
} from '@zhin.js/ui';
import { copyTextSafe, generateSecureToken, isLoopbackUrl, previewCallbackUrl } from './rpc.js';
import type { NapcatAccountFormValues, NapcatConnectionMode, NapcatEditorState } from './types.js';

export interface AccountDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly editor: NapcatEditorState | undefined;
  readonly idPattern?: string;
  readonly idHint?: string;
  readonly busy: boolean;
  readonly submitError?: string;
  readonly t: (zh: string, ...values: readonly (string | number)[]) => string;
  readonly onSubmit: (values: NapcatAccountFormValues, startAfterAdd: boolean) => Promise<void>;
}

export interface NapcatAccountFormProps {
  readonly formId: string;
  readonly mode: 'add' | 'edit';
  readonly values: NapcatAccountFormValues;
  readonly originalId: string;
  readonly hadToken: boolean;
  readonly idPattern?: string;
  readonly idHint?: string;
  readonly busy: boolean;
  readonly error?: string;
  readonly t: (zh: string, ...values: readonly (string | number)[]) => string;
  readonly onChange: (next: NapcatAccountFormValues) => void;
  readonly onClearError: () => void;
  readonly onSetLocalError: (message: string) => void;
  readonly onSubmitForm: (values: NapcatAccountFormValues, startAfterAdd: boolean) => Promise<void>;
}

const DEFAULT_VALUES: NapcatAccountFormValues = {
  id: '',
  connection: 'ws',
  url: 'ws://127.0.0.1:3001',
  path: '/napcat/ws',
  http_url: 'http://127.0.0.1:3000',
  post_path: '/napcat/event',
  access_token: '',
  reconnect_interval: '5000',
  heartbeat_interval: '30000',
  poll_interval: '30000',
  commandPrefix: '',
};

export function validateNapcatForm(
  form: NapcatAccountFormValues,
  isReplace: boolean,
  t: (zh: string, ...values: readonly (string | number)[]) => string,
  idPattern?: string,
  idHint?: string,
): string | undefined {
  const cleanId = form.id.trim();
  if (!cleanId) return t('账号 ID 不能为空');
  if (idPattern) {
    try {
      const re = new RegExp(idPattern, 'u');
      if (!re.test(cleanId)) {
        return idHint || t('账号 ID 格式不符合规范');
      }
    } catch {
      // ignore invalid pattern
    }
  }
  if (form.connection === 'ws' && !form.url.trim()) {
    return t('正向 WS 模式必须填写 ws:// 或 wss:// 地址');
  }
  if (form.connection === 'wss' && !form.path.trim().startsWith('/')) {
    return t('反向 WS 模式必须填写以 / 开头的挂载路径');
  }
  if (form.connection === 'http' && (!form.http_url.trim() || !form.post_path.trim().startsWith('/'))) {
    return t('HTTP 模式必须填写 HTTP API 地址与 POST 上报路径');
  }
  if (isReplace && form.access_token.trim() === '••••••') {
    return t('替换账号身份时不能提交遮蔽令牌，请重新填写或清空 Access Token');
  }
  for (const numText of [form.reconnect_interval, form.heartbeat_interval, form.poll_interval]) {
    if (numText.trim()) {
      const n = Number(numText.trim());
      if (!Number.isFinite(n) || n < 0) {
        return t('重连 / 心跳 / 轮询间隔必须为非负整数');
      }
    }
  }
  return undefined;
}

export function NapcatAccountForm({
  formId,
  mode,
  values,
  originalId,
  hadToken,
  idPattern,
  idHint,
  busy,
  error,
  t,
  onChange,
  onClearError,
  onSetLocalError,
  onSubmitForm,
}: NapcatAccountFormProps) {
  const baseId = useId();
  const [showToken, setShowToken] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const isEdit = mode === 'edit';
  const isReplace = Boolean(isEdit && values.id.trim() !== originalId);
  const liveWssPreview = useMemo(() => previewCallbackUrl(values.path || '/napcat/ws', 'ws'), [values.path]);
  const liveHttpPostPreview = useMemo(() => previewCallbackUrl(values.post_path || '/napcat/event', 'http'), [values.post_path]);

  const setField = <K extends keyof NapcatAccountFormValues>(key: K, value: NapcatAccountFormValues[K]) => {
    onChange({ ...values, [key]: value });
    onClearError();
  };

  const handleCopy = async (key: string, value: string) => {
    if (await copyTextSafe(value)) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
    }
  };

  const handleGenerateToken = () => {
    try {
      const token = generateSecureToken(24);
      setField('access_token', token);
      setShowToken(true);
    } catch {
      onSetLocalError(t('当前浏览环境不支持加密随机数生成（crypto.getRandomValues）'));
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const err = validateNapcatForm(values, isReplace, t, idPattern, idHint);
    if (err) {
      onSetLocalError(err);
      return;
    }
    void onSubmitForm({ ...values, id: values.id.trim() }, false);
  };

  const tokenCanCopy = Boolean(values.access_token.trim() && values.access_token.trim() !== '••••••');

  return (
    <form id={formId} onSubmit={handleSubmit}>
      <ContentStack gap="stack">
        {error ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        {isReplace ? (
          <Alert variant="warning">
            <ShieldAlert aria-hidden="true" />
            <AlertDescription>
              {t('修改账号 ID 将触发身份替换（endpoint-replace），请确认重填非遮蔽 Access Token（如有设置）。')}
            </AlertDescription>
          </Alert>
        ) : null}

        <FormField label={t('账号 ID')} htmlFor={`${baseId}-id`} required hint={idHint}>
          <Input
            id={`${baseId}-id`}
            value={values.id}
            onChange={(e) => setField('id', e.target.value)}
            placeholder={t('如：napcat-main（同实例内唯一）')}
            disabled={busy}
            autoComplete="off"
          />
        </FormField>

        <FormField label={t('连接模式')}>
          <Segmented<NapcatConnectionMode>
            aria-label={t('连接模式')}
            value={values.connection}
            onValueChange={(value) => setField('connection', value)}
            options={[
              { value: 'ws', label: t('正向 WS (ws)') },
              { value: 'wss', label: t('反向 WS (wss)') },
              { value: 'http', label: t('HTTP API (http)') },
            ]}
          />
        </FormField>

        {values.connection === 'ws' ? (
          <FormField label={t('正向 WebSocket 地址')} htmlFor={`${baseId}-url`} required>
            <Input
              id={`${baseId}-url`}
              value={values.url}
              onChange={(e) => setField('url', e.target.value)}
              placeholder="ws://127.0.0.1:3001"
              disabled={busy}
            />
          </FormField>
        ) : null}

        {values.connection === 'wss' ? (
          <ContentStack gap="tight">
            <FormField label={t('反向 WebSocket 挂载路径')} htmlFor={`${baseId}-path`} required>
              <Input
                id={`${baseId}-path`}
                value={values.path}
                onChange={(e) => setField('path', e.target.value)}
                placeholder="/napcat/ws"
                disabled={busy}
              />
            </FormField>
            <div className="flex flex-wrap items-center justify-between gap-2 bg-sunken rounded-sub p-3">
              <div className="min-w-0 flex-1 text-label">
                <span className="text-muted-foreground">{t('实时回调地址预览：')}</span>
                <CodeText className="break-all">{liveWssPreview}</CodeText>
              </div>
              <Button
                type="button"
                variant="white"
                size="sm"
                onClick={() => void handleCopy('wss', liveWssPreview)}
                className="console-touch"
              >
                {copiedKey === 'wss' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                {copiedKey === 'wss' ? t('已复制') : t('复制回调地址')}
              </Button>
            </div>
            {isLoopbackUrl(liveWssPreview) ? (
              <p className="text-label text-muted-foreground">
                {t('这个地址只有机器人所在的电脑能连上。对方装在另一台机器或 Docker 里时，请换成机器人所在机器的 IP，并把 http.host 改成 0.0.0.0')}
              </p>
            ) : null}
          </ContentStack>
        ) : null}

        {values.connection === 'http' ? (
          <ContentStack gap="tight">
            <Grid min="14rem">
              <FormField label={t('HTTP API 基址')} htmlFor={`${baseId}-http-url`} required>
                <Input
                  id={`${baseId}-http-url`}
                  value={values.http_url}
                  onChange={(e) => setField('http_url', e.target.value)}
                  placeholder="http://127.0.0.1:3000"
                  disabled={busy}
                />
              </FormField>
              <FormField label={t('HTTP POST 事件路径')} htmlFor={`${baseId}-post-path`} required>
                <Input
                  id={`${baseId}-post-path`}
                  value={values.post_path}
                  onChange={(e) => setField('post_path', e.target.value)}
                  placeholder="/napcat/event"
                  disabled={busy}
                />
              </FormField>
            </Grid>
            <div className="flex flex-wrap items-center justify-between gap-2 bg-sunken rounded-sub p-3">
              <div className="min-w-0 flex-1 text-label">
                <span className="text-muted-foreground">{t('实时回调地址预览：')}</span>
                <CodeText className="break-all">{liveHttpPostPreview}</CodeText>
              </div>
              <Button
                type="button"
                variant="white"
                size="sm"
                onClick={() => void handleCopy('http', liveHttpPostPreview)}
                className="console-touch"
              >
                {copiedKey === 'http' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                {copiedKey === 'http' ? t('已复制') : t('复制回调地址')}
              </Button>
            </div>
            {isLoopbackUrl(liveHttpPostPreview) ? (
              <p className="text-label text-muted-foreground">
                {t('这个地址只有机器人所在的电脑能连上。对方装在另一台机器或 Docker 里时，请换成机器人所在机器的 IP，并把 http.host 改成 0.0.0.0')}
              </p>
            ) : null}
          </ContentStack>
        ) : null}

        <FormField
          label={t('安全认证密钥（Access Token）')}
          htmlFor={`${baseId}-token`}
          hint={
            isEdit && hadToken
              ? t('留空保持原密钥；输入新令牌或 ${NAPCAT_TOKEN} 可覆盖')
              : t('可选，推荐通过随机生成按钮创建强密钥')
          }
        >
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-0" style={{ flex: '1 1 14rem' }}>
              <Input
                id={`${baseId}-token`}
                type={showToken ? 'text' : 'password'}
                value={values.access_token}
                onChange={(e) => setField('access_token', e.target.value)}
                placeholder="${NAPCAT_TOKEN}"
                disabled={busy}
                autoComplete="new-password"
              />
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              aria-label={showToken ? t('隐藏令牌') : t('显示令牌')}
              onClick={() => setShowToken((prev) => !prev)}
              disabled={busy}
              className="console-touch"
            >
              {showToken ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleGenerateToken}
              disabled={busy}
              className="console-touch"
            >
              <Sparkles aria-hidden="true" />
              {t('随机生成')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void handleCopy('token', values.access_token)}
              disabled={busy || !tokenCanCopy}
              className="console-touch"
            >
              {copiedKey === 'token' ? <Check aria-hidden="true" /> : <KeyRound aria-hidden="true" />}
              {copiedKey === 'token' ? t('已复制') : t('复制令牌')}
            </Button>
          </div>
        </FormField>

        <Grid min="10rem">
          {values.connection === 'ws' ? (
            <FormField label={t('重连间隔 (ms)')} htmlFor={`${baseId}-reconnect`}>
              <Input
                id={`${baseId}-reconnect`}
                type="number"
                min={0}
                value={values.reconnect_interval}
                onChange={(e) => setField('reconnect_interval', e.target.value)}
                placeholder="5000"
                disabled={busy}
              />
            </FormField>
          ) : null}

          {values.connection !== 'http' ? (
            <FormField label={t('心跳间隔 (ms)')} htmlFor={`${baseId}-heartbeat`}>
              <Input
                id={`${baseId}-heartbeat`}
                type="number"
                min={0}
                value={values.heartbeat_interval}
                onChange={(e) => setField('heartbeat_interval', e.target.value)}
                placeholder="30000"
                disabled={busy}
              />
            </FormField>
          ) : (
            <FormField label={t('轮询间隔 (ms)')} htmlFor={`${baseId}-poll`}>
              <Input
                id={`${baseId}-poll`}
                type="number"
                min={0}
                value={values.poll_interval}
                onChange={(e) => setField('poll_interval', e.target.value)}
                placeholder="30000"
                disabled={busy}
              />
            </FormField>
          )}

          <FormField
            label={t('命令前缀')}
            htmlFor={`${baseId}-prefix`}
            hint={t('可用 / 或 # 限制触发命令前缀，留空不限制')}
          >
            <Input
              id={`${baseId}-prefix`}
              value={values.commandPrefix}
              onChange={(e) => setField('commandPrefix', e.target.value)}
              placeholder="/"
              disabled={busy}
            />
          </FormField>
        </Grid>
      </ContentStack>
    </form>
  );
}

export function NapcatAccountDialog({
  open,
  onOpenChange,
  editor,
  idPattern,
  idHint,
  busy,
  submitError,
  t,
  onSubmit,
}: AccountDialogProps) {
  const formId = useId();
  const [form, setForm] = useState<NapcatAccountFormValues>(DEFAULT_VALUES);
  const [localError, setLocalError] = useState<string | undefined>();

  useEffect(() => {
    if (open && editor) {
      setForm(editor.initialValues);
      setLocalError(undefined);
    }
  }, [open, editor]);

  const isEdit = editor?.mode === 'edit';
  const isReplace = Boolean(isEdit && editor && form.id.trim() !== editor.originalId);
  const combinedError = localError ?? submitError;

  const submitForm = async (startAfterAdd: boolean) => {
    if (busy) return;
    const err = validateNapcatForm(form, isReplace, t, idPattern, idHint);
    if (err) {
      setLocalError(err);
      return;
    }
    setLocalError(undefined);
    await onSubmit({ ...form, id: form.id.trim() }, startAfterAdd);
  };

  return (
    <WorkbenchDrawer
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && busy) return;
        onOpenChange(nextOpen);
      }}
      size="wide"
      title={isEdit ? t('编辑 NapCat 账号') : t('新增 NapCat 账号')}
      description={t('填写接入模式、鉴权密钥与保活间隔，保存后按当前代次提交。')}
      footer={(
        <>
          <Button
            type="button"
            variant="secondary"
            onClick={() => onOpenChange(false)}
            disabled={busy}
            className="console-touch"
          >
            {t('取消')}
          </Button>
          <Button
            type="button"
            variant={isEdit ? 'primary' : 'outline'}
            loading={busy}
            onClick={() => void submitForm(false)}
            className="console-touch"
          >
            {t('保存配置')}
          </Button>
          {!isEdit ? (
            <Button
              type="button"
              variant="primary"
              loading={busy}
              onClick={() => void submitForm(true)}
              className="console-touch"
            >
              {t('保存并启动')}
            </Button>
          ) : null}
        </>
      )}
    >
      <NapcatAccountForm
        formId={formId}
        mode={editor?.mode ?? 'add'}
        values={form}
        originalId={editor?.originalId ?? ''}
        hadToken={Boolean(editor?.hadToken)}
        idPattern={idPattern}
        idHint={idHint}
        busy={busy}
        error={combinedError}
        t={t}
        onChange={setForm}
        onClearError={() => setLocalError(undefined)}
        onSetLocalError={setLocalError}
        onSubmitForm={onSubmit}
      />
    </WorkbenchDrawer>
  );
}
