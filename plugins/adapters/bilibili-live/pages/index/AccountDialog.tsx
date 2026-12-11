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
  Textarea,
} from '@zhin.js/console-ui';
import { useLocale } from '@zhin.js/client';
import { CookieIcon, WandIcon } from './icons.js';
import { extractBilibiliCookieParts, extractRoomIdInput } from './rpc.js';
import type {
  AccountEditorState,
  BilibiliLiveSendMode,
  BilibiliLiveWorkbenchDefaults,
} from './types.js';

const DIALOG_DICT: Readonly<Record<string, string>> = {
  '添加 B 站直播间监听': 'Connect Bilibili Live Room',
  '编辑直播间配置': 'Edit Bilibili Live Room',
  '配置直播间房号与可选登录 Cookie，即可在直播间接收弹幕窗口并在回合结束时回复。':
    'Configure room ID and optional cookies to listen to danmaku windows and reply.',
  '更新房号、弹幕限流参数或 Cookie；修改账号标识 (Endpoint ID) 将自动执行「替换账号」。':
    'Update room ID, danmaku limits, or cookies. Renaming Endpoint ID triggers endpoint-replace.',
  '账号标识 (Endpoint ID)': 'Account ID (Endpoint ID)',
  '本地账号名称，例如 blive-main': 'Local account ID, e.g. blive-main',
  '直播间房号 (Room ID)': 'Live Room ID',
  '支持纯数字短号/长号，或粘贴 live.bilibili.com/ 链接': 'Numeric ID or live.bilibili.com/<id> URL',
  '已从链接提取房号：{0}': 'Extracted room ID: {0}',
  '出站发送模式 (sendMode)': 'Outbound Mode (sendMode)',
  '直接发弹幕 (direct)': 'Direct danmaku (direct)',
  '仅监听不发言 (off)': 'Listen-only (off)',
  '命令前缀': 'Command Prefix',
  '留空表示不限前缀（例如 /、#）': 'Leave empty for unprefixed commands (e.g. /, #)',
  'Cookie SESSDATA': 'Cookie SESSDATA',
  'Cookie bili_jct (CSRF)': 'Cookie bili_jct (CSRF)',
  'Cookie buvid3（可选）': 'Cookie buvid3 (optional)',
  '留空保留已存储凭据；填写新值将更新': 'Leave blank to keep stored value; enter to update',
  '浏览器 Cookie 中的 SESSDATA（匿名监听可留空）': 'SESSDATA cookie (optional for listen-only)',
  '浏览器 Cookie 中的 bili_jct（发弹幕必填）': 'bili_jct cookie (required to send danmaku)',
  '留空将在启动时向平台申请匿名 buvid3': 'Leave empty to fetch anonymous buvid3 at startup',
  '从浏览器整串 Cookie 一键提取': 'Extract fields from full Cookie header',
  '粘贴请求头中的 Cookie: ... 字符串，自动填入 SESSDATA / bili_jct / buvid3（仅在浏览器本地解析）。':
    'Paste raw browser Cookie header to extract SESSDATA / bili_jct / buvid3 locally in browser.',
  '提取并填入': 'Extract Fields',
  '未识别到 SESSDATA、bili_jct 或 buvid3，请确认粘贴内容是否完整。':
    'Could not find SESSDATA, bili_jct, or buvid3 in pasted Cookie string.',
  '已成功解析：{0}': 'Extracted fields: {0}',
  '单条字数上限 (10–100)': 'Max Chars (10–100)',
  '单次拆条上限 (1–5)': 'Max Chunks (1–5)',
  '最小发送间隔（秒，≥2）': 'Min Interval (s, ≥2)',
  '高级接口基址（可选）': 'Advanced API Overrides (optional)',
  '主站 API 基址 (apiBaseUrl)': 'Main API Base URL',
  '直播 API 基址 (liveApiBaseUrl)': 'Live API Base URL',
  '保存后立即连接该直播间': 'Start connecting to live room immediately',
  '提示：修改了 Endpoint ID，保存时将执行「替换账号」（endpoint-replace）。若需保留登录态，请同时重新输入 Cookie 凭据。':
    'Endpoint ID changed: saving will run endpoint-replace. Re-enter cookie credentials if login state should be kept.',
  '请填写账号标识 (Endpoint ID)。': 'Please enter an Account ID (Endpoint ID).',
  '直播间房号必须为正整数（可粘贴 live.bilibili.com 链接自动提取）。':
    'Room ID must be a positive integer (you may paste a live.bilibili.com URL).',
  '单条弹幕长度必须在 10–100 之间。': 'Max characters per danmaku must be between 10 and 100.',
  '拆条数量必须在 1–5 之间。': 'Max chunks per reply must be between 1 and 5.',
  '最小发送间隔必须在 2–3600 秒之间。': 'Minimum send interval must be between 2 and 3600 seconds.',
  '取消': 'Cancel',
  '创建并保存': 'Create & Save',
  '保存更新': 'Save Changes',
  '替换账号并保存': 'Replace & Save',
};

interface AccountDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly defaults: BilibiliLiveWorkbenchDefaults;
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
  const [sessdata, setSessdata] = useState('');
  const [biliJct, setBiliJct] = useState('');
  const [buvid3, setBuvid3] = useState('');
  const [rawCookieInput, setRawCookieInput] = useState('');
  const [cookieHint, setCookieHint] = useState<string | null>(null);
  const [sendMode, setSendMode] = useState<BilibiliLiveSendMode>('direct');
  const [maxLength, setMaxLength] = useState('20');
  const [maxChunks, setMaxChunks] = useState('2');
  const [minSendIntervalSec, setMinSendIntervalSec] = useState('5');
  const [commandPrefix, setCommandPrefix] = useState('');
  const [apiBaseUrl, setApiBaseUrl] = useState('https://api.bilibili.com');
  const [liveApiBaseUrl, setLiveApiBaseUrl] = useState('https://api.live.bilibili.com');
  const [startAfterAdd, setStartAfterAdd] = useState(true);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !editor) return;
    const vals = editor.values;
    setId(editor.id);
    setRoomId(unmasked(vals.roomId));
    setSessdata('');
    setBiliJct('');
    setBuvid3('');
    setRawCookieInput('');
    setCookieHint(null);
    setSendMode(vals.sendMode === 'off' ? 'off' : vals.sendMode === 'direct' ? 'direct' : defaults.sendMode);
    setMaxLength(vals.maxLength || String(defaults.maxLength));
    setMaxChunks(vals.maxChunks || String(defaults.maxChunks));
    setMinSendIntervalSec(vals.minSendIntervalSec || String(defaults.minSendIntervalSec));
    setCommandPrefix(vals.commandPrefix ?? '');
    setApiBaseUrl(vals.apiBaseUrl || defaults.apiBaseUrl);
    setLiveApiBaseUrl(vals.liveApiBaseUrl || defaults.liveApiBaseUrl);
    setStartAfterAdd(true);
    setSubmitError(null);
  }, [open, editor, defaults]);

  const isEdit = editor?.mode === 'edit';
  const needsReplace = Boolean(isEdit && editor && id.trim() !== (editor.originalId ?? editor.id));
  const normalizedRoom = extractRoomIdInput(roomId);
  const roomExtracted = normalizedRoom !== roomId.trim() && /^[1-9]\d*$/u.test(normalizedRoom);

  const handleExtractCookie = () => {
    const parts = extractBilibiliCookieParts(rawCookieInput);
    const found: string[] = [];
    if (parts.sessdata) {
      setSessdata(parts.sessdata);
      found.push('SESSDATA');
    }
    if (parts.biliJct) {
      setBiliJct(parts.biliJct);
      found.push('bili_jct');
    }
    if (parts.buvid3) {
      setBuvid3(parts.buvid3);
      found.push('buvid3');
    }
    if (found.length === 0) {
      setSubmitError(t('未识别到 SESSDATA、bili_jct 或 buvid3，请确认粘贴内容是否完整。'));
      setCookieHint(null);
      return;
    }
    setSubmitError(null);
    setCookieHint(t('已成功解析：{0}', found.join(', ')));
  };

  const handleSave = async () => {
    const trimmedId = id.trim();
    const cleanedRoom = extractRoomIdInput(roomId);
    const lenNum = Number(maxLength.trim() || String(defaults.maxLength));
    const chunksNum = Number(maxChunks.trim() || String(defaults.maxChunks));
    const intervalNum = Number(minSendIntervalSec.trim() || String(defaults.minSendIntervalSec));

    if (!trimmedId) {
      setSubmitError(t('请填写账号标识 (Endpoint ID)。'));
      return;
    }
    if (!/^[1-9]\d*$/u.test(cleanedRoom)) {
      setSubmitError(t('直播间房号必须为正整数（可粘贴 live.bilibili.com 链接自动提取）。'));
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
      roomId: cleanedRoom,
      sendMode,
      maxLength: String(Math.floor(lenNum)),
      maxChunks: String(Math.floor(chunksNum)),
      minSendIntervalSec: String(Math.floor(intervalNum)),
      commandPrefix,
    };
    if (sessdata.trim()) values.sessdata = sessdata.trim();
    if (biliJct.trim()) values.biliJct = biliJct.trim();
    if (buvid3.trim()) values.buvid3 = buvid3.trim();
    if (apiBaseUrl.trim()) values.apiBaseUrl = apiBaseUrl.trim();
    if (liveApiBaseUrl.trim()) values.liveApiBaseUrl = liveApiBaseUrl.trim();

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
            {isEdit ? t('编辑直播间配置') : t('添加 B 站直播间监听')}
          </DialogTitle>
          <DialogDescription>
            {isEdit
              ? t('更新房号、弹幕限流参数或 Cookie；修改账号标识 (Endpoint ID) 将自动执行「替换账号」。')
              : t('配置直播间房号与可选登录 Cookie，即可在直播间接收弹幕窗口并在回合结束时回复。')}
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
                {t('提示：修改了 Endpoint ID，保存时将执行「替换账号」（endpoint-replace）。若需保留登录态，请同时重新输入 Cookie 凭据。')}
              </AlertDescription>
            </Alert>
          )}

          <Grid min="14rem">
            <FormField label={t('账号标识 (Endpoint ID)')} htmlFor="bl-endpoint-id" required>
              <Input
                id="bl-endpoint-id"
                value={id}
                disabled={busy}
                placeholder={t('本地账号名称，例如 blive-main')}
                onChange={(e) => setId(e.target.value)}
              />
            </FormField>

            <FormField
              label={t('直播间房号 (Room ID)')}
              htmlFor="bl-room-id"
              required
              hint={roomExtracted ? t('已从链接提取房号：{0}', normalizedRoom) : undefined}
            >
              <Input
                id="bl-room-id"
                value={roomId}
                disabled={busy}
                placeholder={t('支持纯数字短号/长号，或粘贴 live.bilibili.com/ 链接')}
                onChange={(e) => setRoomId(e.target.value)}
              />
            </FormField>

            <FormField label={t('出站发送模式 (sendMode)')} htmlFor="bl-send-mode">
              <SelectField
                id="bl-send-mode"
                value={sendMode}
                disabled={busy}
                onValueChange={(value) => {
                  if (value === 'direct' || value === 'off') setSendMode(value);
                }}
                options={[
                  { value: 'direct', label: t('直接发弹幕 (direct)') },
                  { value: 'off', label: t('仅监听不发言 (off)') },
                ]}
              />
            </FormField>

            <FormField label={t('命令前缀')} htmlFor="bl-command-prefix">
              <Input
                id="bl-command-prefix"
                value={commandPrefix}
                disabled={busy}
                placeholder={t('留空表示不限前缀（例如 /、#）')}
                onChange={(e) => setCommandPrefix(e.target.value)}
              />
            </FormField>
          </Grid>

          <Disclosure
            summary={
              <span className="inline-flex items-center gap-2">
                <CookieIcon />
                <span>{t('从浏览器整串 Cookie 一键提取')}</span>
              </span>
            }
            description={t('粘贴请求头中的 Cookie: ... 字符串，自动填入 SESSDATA / bili_jct / buvid3（仅在浏览器本地解析）。')}
          >
            <ContentStack gap="tight">
              <Textarea
                rows={3}
                value={rawCookieInput}
                disabled={busy}
                placeholder="SESSDATA=...; bili_jct=...; buvid3=..."
                onChange={(e) => setRawCookieInput(e.target.value)}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm text-muted-foreground">{cookieHint ?? ''}</span>
                <Button type="button" variant="outline" size="sm" disabled={busy} onClick={handleExtractCookie}>
                  <WandIcon />
                  {t('提取并填入')}
                </Button>
              </div>
            </ContentStack>
          </Disclosure>

          <Grid min="14rem">
            <FormField label={t('Cookie SESSDATA')} htmlFor="bl-sessdata">
              <Input
                id="bl-sessdata"
                type="password"
                autoComplete="new-password"
                value={sessdata}
                disabled={busy}
                placeholder={isEdit ? t('留空保留已存储凭据；填写新值将更新') : t('浏览器 Cookie 中的 SESSDATA（匿名监听可留空）')}
                onChange={(e) => setSessdata(e.target.value)}
              />
            </FormField>

            <FormField label={t('Cookie bili_jct (CSRF)')} htmlFor="bl-jct">
              <Input
                id="bl-jct"
                type="password"
                autoComplete="new-password"
                value={biliJct}
                disabled={busy}
                placeholder={isEdit ? t('留空保留已存储凭据；填写新值将更新') : t('浏览器 Cookie 中的 bili_jct（发弹幕必填）')}
                onChange={(e) => setBiliJct(e.target.value)}
              />
            </FormField>
          </Grid>

          <FormField label={t('Cookie buvid3（可选）')} htmlFor="bl-buvid3">
            <Input
              id="bl-buvid3"
              type="password"
              autoComplete="new-password"
              value={buvid3}
              disabled={busy}
              placeholder={isEdit ? t('留空保留已存储凭据；填写新值将更新') : t('留空将在启动时向平台申请匿名 buvid3')}
              onChange={(e) => setBuvid3(e.target.value)}
            />
          </FormField>

          <Grid min="10rem">
            <FormField label={t('单条字数上限 (10–100)')} htmlFor="bl-max-length">
              <Input
                id="bl-max-length"
                type="number"
                value={maxLength}
                disabled={busy}
                onChange={(e) => setMaxLength(e.target.value)}
              />
            </FormField>

            <FormField label={t('单次拆条上限 (1–5)')} htmlFor="bl-max-chunks">
              <Input
                id="bl-max-chunks"
                type="number"
                value={maxChunks}
                disabled={busy}
                onChange={(e) => setMaxChunks(e.target.value)}
              />
            </FormField>

            <FormField label={t('最小发送间隔（秒，≥2）')} htmlFor="bl-min-interval">
              <Input
                id="bl-min-interval"
                type="number"
                value={minSendIntervalSec}
                disabled={busy}
                onChange={(e) => setMinSendIntervalSec(e.target.value)}
              />
            </FormField>
          </Grid>

          <Disclosure summary={t('高级接口基址（可选）')}>
            <Grid min="14rem">
              <FormField label={t('主站 API 基址 (apiBaseUrl)')} htmlFor="bl-api-base">
                <Input
                  id="bl-api-base"
                  value={apiBaseUrl}
                  disabled={busy}
                  onChange={(e) => setApiBaseUrl(e.target.value)}
                />
              </FormField>
              <FormField label={t('直播 API 基址 (liveApiBaseUrl)')} htmlFor="bl-live-base">
                <Input
                  id="bl-live-base"
                  value={liveApiBaseUrl}
                  disabled={busy}
                  onChange={(e) => setLiveApiBaseUrl(e.target.value)}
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
