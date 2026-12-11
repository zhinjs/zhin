import { useEffect, useState } from 'react';
import {
  Alert,
  AlertDescription,
  Button,
  ContentStack,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Disclosure,
  FormField,
  Grid,
  Input,
  SelectField,
  Switch,
} from '@zhin.js/console-ui';
import { useLocale } from '@zhin.js/client';
import { extractDouyinWebRid } from './rpc.js';
import type {
  AccountEditorState,
  DouyinLiveSendMode,
  DouyinLiveWorkbenchDefaults,
} from './types.js';

const DIALOG_DICT: Readonly<Record<string, string>> = {
  '添加抖音直播间监听': 'Connect Douyin Live Room',
  '编辑抖音直播间配置': 'Edit Douyin Live Room',
  '填入抖音直播间 web_rid（或直播间网址）即可连接轻量 protobuf 弹幕流；Cookie 留空时自动申请游客 ttwid。':
    'Enter web_rid or a live.douyin.com URL to connect lightweight protobuf danmaku stream.',
  '更新房号、外部签名服务或弹幕窗口参数；由于平台不支持热换 Cookie，更改账号 ID 或填写新 Cookie 将触发「替换账号」。':
    'Update room ID, signer URL, or danmaku policy. Renaming ID or changing Cookie triggers endpoint-replace.',
  '账号标识 (Endpoint ID)': 'Account ID (Endpoint ID)',
  '本地账号名称，例如 douyin-main': 'Local account ID, e.g. douyin-main',
  '直播间 web_rid 或分享链接': 'Live Room web_rid or URL',
  '输入纯数字 web_rid 或粘贴 https://live.douyin.com/<web_rid>':
    'Numeric web_rid or https://live.douyin.com/<web_rid> URL',
  '已提取 web_rid：{0}': 'Extracted web_rid: {0}',
  '出站发送模式 (sendMode)': 'Outbound Mode (sendMode)',
  '仅监听不发言 (off，推荐)': 'Listen-only (off, recommended)',
  '直接发送预留 (direct，未实现)': 'Direct (reserved, not implemented)',
  '命令前缀': 'Command Prefix',
  '留空表示不限前缀（例如 /、#）': 'Leave empty for unprefixed commands (e.g. /, #)',
  '浏览器 Cookie（可选）': 'Browser Cookie (optional)',
  '留空保留当前配置；输入新 Cookie 将通过替换账号生效':
    'Leave blank to keep stored Cookie; entering a new Cookie replaces the endpoint',
  '整串浏览器 Cookie（留空则在启动时向平台申请游客 ttwid）':
    'Full browser Cookie header (requests guest ttwid at startup if omitted)',
  '外部签名服务 (signerUrl，可选)': 'External Signer URL (optional)',
  'https://signer.example.com/sign（GET ?stub=<X-MS-STUB>）':
    'https://signer.example.com/sign (GET ?stub=<X-MS-STUB>)',
  '弹幕窗口预留参数': 'Danmaku Window Reserved Limits',
  '单条字数上限 (10–100)': 'Max Chars (10–100)',
  '单次拆条上限 (1–5)': 'Max Chunks (1–5)',
  '最小发送间隔（秒，≥2）': 'Min Interval (s, ≥2)',
  '保存后立即连接该直播间': 'Start connecting to live room immediately',
  '提示：修改了 Endpoint ID 或填写了新 Cookie，保存时将执行「替换账号」（endpoint-replace）。':
    'Endpoint ID or Cookie changed: saving will run endpoint-replace to rebuild the endpoint.',
  '请填写账号标识 (Endpoint ID)。': 'Please enter an Account ID (Endpoint ID).',
  'web_rid 必须为正整数（可粘贴 https://live.douyin.com/<web_rid> 自动提取）。':
    'web_rid must be a positive integer (or paste a live.douyin.com URL).',
  'signerUrl 必须以 http:// 或 https:// 开头。': 'signerUrl must start with http:// or https://.',
  '单条弹幕长度必须在 10–100 之间。': 'Max characters must be between 10 and 100.',
  '拆条数量必须在 1–5 之间。': 'Max chunks must be between 1 and 5.',
  '最小发送间隔必须在 2–3600 秒之间。': 'Minimum interval must be between 2 and 3600 seconds.',
  '取消': 'Cancel',
  '创建并保存': 'Create & Save',
  '保存更新': 'Save Changes',
  '替换账号并保存': 'Replace & Save',
};

interface AccountDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly defaults: DouyinLiveWorkbenchDefaults;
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
  const { t } = useLocale(DIALOG_DICT);

  const [id, setId] = useState('');
  const [roomId, setRoomId] = useState('');
  const [cookie, setCookie] = useState('');
  const [signerUrl, setSignerUrl] = useState('');
  const [sendMode, setSendMode] = useState<DouyinLiveSendMode>('off');
  const [maxLength, setMaxLength] = useState('50');
  const [maxChunks, setMaxChunks] = useState('2');
  const [minSendIntervalSec, setMinSendIntervalSec] = useState('5');
  const [commandPrefix, setCommandPrefix] = useState('');
  const [startAfterAdd, setStartAfterAdd] = useState(true);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !editor) return;
    const vals = editor.values;
    setId(editor.id);
    setRoomId(unmasked(vals.roomId));
    setCookie('');
    setSignerUrl(unmasked(vals.signerUrl ?? defaults.signerUrl ?? undefined));
    setSendMode(vals.sendMode === 'direct' ? 'direct' : vals.sendMode === 'off' ? 'off' : defaults.sendMode);
    setMaxLength(vals.maxLength || String(defaults.maxLength));
    setMaxChunks(vals.maxChunks || String(defaults.maxChunks));
    setMinSendIntervalSec(vals.minSendIntervalSec || String(defaults.minSendIntervalSec));
    setCommandPrefix(vals.commandPrefix ?? '');
    setStartAfterAdd(true);
    setSubmitError(null);
  }, [open, editor, defaults]);

  const isEdit = editor?.mode === 'edit';
  const needsReplace = Boolean(
    isEdit &&
      editor &&
      (id.trim() !== (editor.originalId ?? editor.id) || cookie.trim().length > 0),
  );
  const normalizedRid = extractDouyinWebRid(roomId);
  const ridExtracted = normalizedRid !== roomId.trim() && /^[1-9]\d*$/u.test(normalizedRid);

  const handleSave = async () => {
    const trimmedId = id.trim();
    const cleanedRid = extractDouyinWebRid(roomId);
    const trimmedSigner = signerUrl.trim();
    const lenNum = Number(maxLength.trim() || String(defaults.maxLength));
    const chunksNum = Number(maxChunks.trim() || String(defaults.maxChunks));
    const intervalNum = Number(minSendIntervalSec.trim() || String(defaults.minSendIntervalSec));

    if (!trimmedId) {
      setSubmitError(t('请填写账号标识 (Endpoint ID)。'));
      return;
    }
    if (!/^[1-9]\d*$/u.test(cleanedRid)) {
      setSubmitError(t('web_rid 必须为正整数（可粘贴 https://live.douyin.com/<web_rid> 自动提取）。'));
      return;
    }
    if (trimmedSigner && !/^https?:\/\//iu.test(trimmedSigner)) {
      setSubmitError(t('signerUrl 必须以 http:// 或 https:// 开头。'));
      return;
    }
    if (!Number.isFinite(lenNum) || lenNum < 10 || lenNum > 100) {
      setSubmitError(t('单条弹幕长度必须在 10–100 之间。'));
      return;
    }
    if (!Number.isFinite(chunksNum) || chunksNum < 1 || chunksNum > 5) {
      setSubmitError(t('拆条数量必须在 1–5 之间。'));
      return;
    }
    if (!Number.isFinite(intervalNum) || intervalNum < 2 || intervalNum > 3600) {
      setSubmitError(t('最小发送间隔必须在 2–3600 秒之间。'));
      return;
    }

    const values: Record<string, string> = {
      roomId: cleanedRid,
      sendMode,
      maxLength: String(Math.floor(lenNum)),
      maxChunks: String(Math.floor(chunksNum)),
      minSendIntervalSec: String(Math.floor(intervalNum)),
      commandPrefix,
    };
    if (cookie.trim()) values.cookie = cookie.trim();
    if (trimmedSigner) values.signerUrl = trimmedSigner;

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
            {isEdit ? t('编辑抖音直播间配置') : t('添加抖音直播间监听')}
          </DialogTitle>
          <DialogDescription>
            {isEdit
              ? t('更新房号、外部签名服务或弹幕窗口参数；由于平台不支持热换 Cookie，更改账号 ID 或填写新 Cookie 将触发「替换账号」。')
              : t('填入抖音直播间 web_rid（或直播间网址）即可连接轻量 protobuf 弹幕流；Cookie 留空时自动申请游客 ttwid。')}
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
                {t('提示：修改了 Endpoint ID 或填写了新 Cookie，保存时将执行「替换账号」（endpoint-replace）。')}
              </AlertDescription>
            </Alert>
          )}

          <Grid min="14rem">
            <FormField label={t('账号标识 (Endpoint ID)')} htmlFor="dy-endpoint-id" required>
              <Input
                id="dy-endpoint-id"
                value={id}
                disabled={busy}
                placeholder={t('本地账号名称，例如 douyin-main')}
                onChange={(e) => setId(e.target.value)}
              />
            </FormField>

            <FormField
              label={t('直播间 web_rid 或分享链接')}
              htmlFor="dy-room-id"
              required
              hint={ridExtracted ? t('已提取 web_rid：{0}', normalizedRid) : undefined}
            >
              <Input
                id="dy-room-id"
                value={roomId}
                disabled={busy}
                placeholder={t('输入纯数字 web_rid 或粘贴 https://live.douyin.com/<web_rid>')}
                onChange={(e) => setRoomId(e.target.value)}
              />
            </FormField>

            <FormField label={t('出站发送模式 (sendMode)')} htmlFor="dy-send-mode">
              <SelectField
                id="dy-send-mode"
                value={sendMode}
                disabled={busy}
                onValueChange={(value) => {
                  if (value === 'off' || value === 'direct') setSendMode(value);
                }}
                options={[
                  { value: 'off', label: t('仅监听不发言 (off，推荐)') },
                  { value: 'direct', label: t('直接发送预留 (direct，未实现)') },
                ]}
              />
            </FormField>

            <FormField label={t('命令前缀')} htmlFor="dy-command-prefix">
              <Input
                id="dy-command-prefix"
                value={commandPrefix}
                disabled={busy}
                placeholder={t('留空表示不限前缀（例如 /、#）')}
                onChange={(e) => setCommandPrefix(e.target.value)}
              />
            </FormField>
          </Grid>

          <FormField label={t('浏览器 Cookie（可选）')} htmlFor="dy-cookie">
            <Input
              id="dy-cookie"
              type="password"
              autoComplete="new-password"
              value={cookie}
              disabled={busy}
              placeholder={
                isEdit
                  ? t('留空保留当前配置；输入新 Cookie 将通过替换账号生效')
                  : t('整串浏览器 Cookie（留空则在启动时向平台申请游客 ttwid）')
              }
              onChange={(e) => setCookie(e.target.value)}
            />
          </FormField>

          <FormField label={t('外部签名服务 (signerUrl，可选)')} htmlFor="dy-signer-url">
            <Input
              id="dy-signer-url"
              value={signerUrl}
              disabled={busy}
              placeholder={t('https://signer.example.com/sign（GET ?stub=<X-MS-STUB>）')}
              onChange={(e) => setSignerUrl(e.target.value)}
            />
          </FormField>

          <Disclosure summary={t('弹幕窗口预留参数')}>
            <Grid min="10rem">
              <FormField label={t('单条字数上限 (10–100)')} htmlFor="dy-max-length">
                <Input
                  id="dy-max-length"
                  type="number"
                  value={maxLength}
                  disabled={busy}
                  onChange={(e) => setMaxLength(e.target.value)}
                />
              </FormField>

              <FormField label={t('单次拆条上限 (1–5)')} htmlFor="dy-max-chunks">
                <Input
                  id="dy-max-chunks"
                  type="number"
                  value={maxChunks}
                  disabled={busy}
                  onChange={(e) => setMaxChunks(e.target.value)}
                />
              </FormField>

              <FormField label={t('最小发送间隔（秒，≥2）')} htmlFor="dy-min-interval">
                <Input
                  id="dy-min-interval"
                  type="number"
                  value={minSendIntervalSec}
                  disabled={busy}
                  onChange={(e) => setMinSendIntervalSec(e.target.value)}
                />
              </FormField>
            </Grid>
          </Disclosure>

          {!isEdit && (
            <div className="flex items-center justify-between gap-4 rounded-md border p-3">
              <span className="text-sm">{t('保存后立即连接该直播间')}</span>
              <Switch
                checked={startAfterAdd}
                disabled={busy}
                aria-label={t('保存后立即连接该直播间')}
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
