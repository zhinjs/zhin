import { useEffect, useId, useState, type FormEvent } from 'react';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Chip,
  ContentStack,
  Disclosure,
  FormField,
  Grid,
  Input,
  SelectField,
  Switch,
  WorkbenchDrawer,
} from '@zhin.js/ui';
import { SecretInput } from '@zhin.js/client';
import { useIcqqText } from './i18n.js';
import { IconZap } from './icons.js';
import type { IcqqAccountFormValues, QsignCheckResponse } from './types.js';

const PLATFORM_OPTIONS = [
  { value: '5', messageKey: '5 - iPad 平板（推荐，兼容性与风控较稳）' },
  { value: '2', messageKey: '2 - aPad 平板' },
  { value: '1', messageKey: '1 - Android 手机' },
  { value: '6', messageKey: '6 - Android Pad' },
  { value: '4', messageKey: '4 - macOS 桌面' },
  { value: '3', messageKey: '3 - Android 手表' },
] as const;

const LOG_LEVEL_OPTIONS = [
  { value: 'warn', messageKey: 'warn（默认，仅记录异常与离线）' },
  { value: 'info', messageKey: 'info（记录常规上线与系统状态）' },
  { value: 'debug', messageKey: 'debug（含收发消息脱敏摘要）' },
  { value: 'trace', messageKey: 'trace（最细粒度 SDK 调试）' },
  { value: 'error', messageKey: 'error（仅严重错误）' },
  { value: 'fatal', messageKey: 'fatal（仅致命故障）' },
  { value: 'off', messageKey: 'off（关闭 SDK 日志）' },
] as const;

const VER_PRESETS = ['9.1.70', '9.0.90', '9.0.50'] as const;

export interface AccountFormDialogProps {
  readonly open: boolean;
  readonly mode: 'add' | 'edit';
  readonly initialValues: IcqqAccountFormValues;
  readonly initialId?: string;
  readonly submitting: boolean;
  readonly error?: string | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSubmit: (values: IcqqAccountFormValues) => Promise<void>;
  readonly onTestSignUrl: (signApiAddr: string) => Promise<QsignCheckResponse>;
}

export function AccountFormDialog({
  open,
  mode,
  initialValues,
  initialId,
  submitting,
  error,
  onOpenChange,
  onSubmit,
  onTestSignUrl,
}: AccountFormDialogProps) {
  const t = useIcqqText();
  const formId = useId();
  const [form, setForm] = useState<IcqqAccountFormValues>(initialValues);
  const [localError, setLocalError] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<QsignCheckResponse | null>(null);

  useEffect(() => {
    if (!open) return;
    setForm(initialValues);
    setLocalError(null);
    setProbeResult(null);
  }, [open, initialValues]);

  const identityChanged = mode === 'edit' && Boolean(initialId) && form.id.trim() !== initialId;

  const handleTestQsign = async () => {
    const target = form.signApiAddr.trim();
    if (!target || target === '••••••') {
      setLocalError(t('请输入完整的签名服务地址（例如 https://qsign.example.com/sign）后再测速'));
      return;
    }
    setLocalError(null);
    setProbing(true);
    try {
      const res = await onTestSignUrl(target);
      setProbeResult(res);
    } catch (caught) {
      setProbeResult({
        ok: false,
        checkedAt: Date.now(),
        targetCount: 0,
        reachableCount: 0,
        results: [],
        reachable: false,
        message: caught instanceof Error ? t(caught.message) : t('QSign 探测请求失败'),
      });
    } finally {
      setProbing(false);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const id = form.id.trim();
    if (!/^\d+$/u.test(id)) {
      setLocalError(t('QQ 号必须是纯数字（例如 10001）'));
      return;
    }
    setLocalError(null);
    await onSubmit({
      ...form,
      id,
      ver: form.ver.trim(),
      signApiAddr: form.signApiAddr.trim(),
      dataDir: form.dataDir.trim(),
      commandPrefix: form.commandPrefix.trim(),
    });
  };

  return (
    <WorkbenchDrawer
      open={open}
      onOpenChange={onOpenChange}
      size="wide"
      title={mode === 'add' ? t('添加 ICQQ 账号') : t('编辑 ICQQ 账号 {0}', initialId ?? '')}
      description={
        mode === 'add'
          ? t('配置 QQ 账号、登录协议与 QSign 签名地址，保存后可直接启动扫码或滑块登录。')
          : t('修改协议参数会就地更新或重连生效；留空密码和未改动的脱敏地址将保留原值。')
      }
      footer={
        <>
          <Button type="button" variant="ghost" disabled={submitting} onClick={() => onOpenChange(false)}>
            {t('取消')}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            disabled={submitting}
            aria-busy={submitting || undefined}
          >
            {submitting ? t('正在保存…') : mode === 'add' ? t('创建账号') : identityChanged ? t('替换账号实例') : t('保存更改')}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={(e) => { void handleSubmit(e); }}>
        <ContentStack gap="stack">
          {(localError || error) && (
            <Alert variant="destructive">
              <AlertDescription>{localError ?? error}</AlertDescription>
            </Alert>
          )}

          <Grid min="14rem">
            <FormField label={t('QQ 号')} htmlFor="icqq-form-id" required hint={t('仅支持数字 UIN；修改 QQ 号将替换实例身份')}>
              <Input
                id="icqq-form-id"
                value={form.id}
                placeholder={t('例如 10001')}
                disabled={submitting}
                onChange={(e) => setForm((prev) => ({ ...prev, id: e.target.value }))}
              />
            </FormField>

            <FormField
              label={t('QQ 密码（可选）')}
              htmlFor="icqq-form-password"
              hint={mode === 'edit' ? t('留空表示保持已存密码或继续扫码登录') : t('留空可直接走二维码扫码登录；支持 ${ENV} 引用')}
            >
              <SecretInput
                id="icqq-form-password"
                autoComplete="new-password"
                value={form.password}
                placeholder={mode === 'edit' ? t('••••••（留空保留）') : t('留空启用扫码登录')}
                disabled={submitting}
                onChange={(e) => setForm((prev) => ({ ...prev, password: e.target.value }))}
              />
            </FormField>
          </Grid>

          {identityChanged && (
            <Alert variant="warning">
              <AlertDescription>
                {t('你更改了 QQ 号（{0} → {1}），保存时会停用旧实例并创建新身份实例。', initialId ?? '', form.id.trim())}
              </AlertDescription>
            </Alert>
          )}

          <Grid min="14rem">
            <FormField label={t('登录设备协议（platform）')} htmlFor="icqq-form-platform">
              <SelectField
                id="icqq-form-platform"
                options={PLATFORM_OPTIONS.map(({ value, messageKey }) => ({ value, label: t(messageKey) }))}
                value={form.platform}
                disabled={submitting}
                onValueChange={(value) => setForm((prev) => ({ ...prev, platform: value }))}
              />
            </FormField>

            <FormField label={t('协议版本号（ver）')} htmlFor="icqq-form-ver">
              <ContentStack gap="tight">
                <Input
                  id="icqq-form-ver"
                  value={form.ver}
                  placeholder={t('例如 9.1.70')}
                  disabled={submitting}
                  onChange={(e) => setForm((prev) => ({ ...prev, ver: e.target.value }))}
                />
                <div className="zhin-icqq-pills">
                  {VER_PRESETS.map((preset) => (
                    <Chip
                      key={preset}
                      pressed={form.ver === preset}
                      disabled={submitting}
                      onClick={() => setForm((prev) => ({ ...prev, ver: preset }))}
                    >
                      {preset}
                    </Chip>
                  ))}
                </div>
              </ContentStack>
            </FormField>
          </Grid>

          <FormField
            label={t('QSign 签名服务地址（signApiAddr）')}
            htmlFor="icqq-form-sign"
            hint={t('用于协议包签名，保存前可一键测速')}
          >
            <ContentStack gap="tight">
              <div className="zhin-icqq-inline-field">
                <Input
                  id="icqq-form-sign"
                  value={form.signApiAddr}
                  placeholder="https://qsign.example.com/sign"
                  disabled={submitting || probing}
                  onChange={(e) => {
                    setProbeResult(null);
                    setForm((prev) => ({ ...prev, signApiAddr: e.target.value }));
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={submitting || probing || !form.signApiAddr.trim() || form.signApiAddr === '••••••'}
                  aria-busy={probing || undefined}
                  onClick={() => { void handleTestQsign(); }}
                >
                  <IconZap />
                  {probing ? t('探测中…') : t('一键测速')}
                </Button>
              </div>
              {probeResult && (
                <div className="zhin-icqq-pills">
                  <Badge variant={probeResult.reachable ? 'success' : 'destructive'}>
                    {probeResult.reachable ? t('连通正常') : probeResult.blocked ? t('已拦截') : t('不可达')}
                  </Badge>
                  <span className="zhin-icqq-muted-meta">
                    {probeResult.message}
                    {probeResult.urlDisplay ? ` · ${probeResult.urlDisplay}` : ''}
                  </span>
                </div>
              )}
            </ContentStack>
          </FormField>

          <Grid min="14rem">
            <div className="zhin-icqq-switch-row">
              <div className="zhin-icqq-switch-copy">
                <span className="zhin-icqq-switch-title">{t('QQNT 协议栈（qqnt）')}</span>
                <span className="zhin-icqq-switch-desc">{t('启用新版 QQNT 协议传输能力')}</span>
              </div>
              <Switch
                aria-label={t('启用 QQNT 协议栈')}
                checked={form.qqnt}
                disabled={submitting}
                onCheckedChange={(checked) => setForm((prev) => ({ ...prev, qqnt: checked }))}
              />
            </div>

            <div className="zhin-icqq-switch-row">
              <div className="zhin-icqq-switch-copy">
                <span className="zhin-icqq-switch-title">{t('QQNT 登录流（ntLogin）')}</span>
                <span className="zhin-icqq-switch-desc">{t('启用 QQNT 扫码/令牌登录模式')}</span>
              </div>
              <Switch
                aria-label={t('启用 QQNT 登录流')}
                checked={form.ntLogin}
                disabled={submitting}
                onCheckedChange={(checked) => setForm((prev) => ({ ...prev, ntLogin: checked }))}
              />
            </div>
          </Grid>

          <Grid min="14rem">
            <FormField label={t('命令前缀（commandPrefix）')} htmlFor="icqq-form-prefix" hint={t('例如 # 或 $，留空沿用全局或适配器默认值')}>
              <Input
                id="icqq-form-prefix"
                value={form.commandPrefix}
                placeholder={t('例如 #')}
                disabled={submitting}
                onChange={(e) => setForm((prev) => ({ ...prev, commandPrefix: e.target.value }))}
              />
            </FormField>

            <FormField label={t('SDK 日志级别（logLevel）')} htmlFor="icqq-form-loglevel">
              <SelectField
                id="icqq-form-loglevel"
                options={LOG_LEVEL_OPTIONS.map(({ value, messageKey }) => ({ value, label: t(messageKey) }))}
                value={form.logLevel}
                disabled={submitting}
                onValueChange={(value) => setForm((prev) => ({ ...prev, logLevel: value }))}
              />
            </FormField>
          </Grid>

          <Disclosure summary={t('连接高可用与会话目录设置')} description="dataDir / autoReconnect / autoServer">
            <ContentStack gap="stack">
              <FormField label={t('会话数据目录（dataDir）')} htmlFor="icqq-form-datadir" hint={t('存放 device.json 与登录 Token 缓存')}>
                <Input
                  id="icqq-form-datadir"
                  value={form.dataDir}
                  placeholder={`data/icqq/${form.id.trim() || '10001'}`}
                  disabled={submitting}
                  onChange={(e) => setForm((prev) => ({ ...prev, dataDir: e.target.value }))}
                />
              </FormField>

              <Grid min="14rem">
                <div className="zhin-icqq-switch-row">
                  <div className="zhin-icqq-switch-copy">
                    <span className="zhin-icqq-switch-title">{t('掉线自动重连（autoReconnect）')}</span>
                    <span className="zhin-icqq-switch-desc">{t('网络中断或被动掉线后自动退避重连')}</span>
                  </div>
                  <Switch
                    aria-label={t('自动重连')}
                    checked={form.autoReconnect}
                    disabled={submitting}
                    onCheckedChange={(checked) => setForm((prev) => ({ ...prev, autoReconnect: checked }))}
                  />
                </div>

                <div className="zhin-icqq-switch-row">
                  <div className="zhin-icqq-switch-copy">
                    <span className="zhin-icqq-switch-title">{t('自动优选服务器（autoServer）')}</span>
                    <span className="zhin-icqq-switch-desc">{t('由 SDK 自动探测并选择低延迟腾讯接入点')}</span>
                  </div>
                  <Switch
                    aria-label={t('自动优选服务器')}
                    checked={form.autoServer}
                    disabled={submitting}
                    onCheckedChange={(checked) => setForm((prev) => ({ ...prev, autoServer: checked }))}
                  />
                </div>
              </Grid>
            </ContentStack>
          </Disclosure>
        </ContentStack>
      </form>
    </WorkbenchDrawer>
  );
}
