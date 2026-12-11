import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  QrCode,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { PluginUiText } from '@zhin.js/client';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Chip,
  ContentStack,
  InlineCode,
  MediaPreview,
  Section,
  StatusDot,
} from '@zhin.js/console-ui';
import {
  formatCountdown,
  type IpadWechatAccountView,
} from './workbench.js';

export interface QrLoginPanelProps {
  readonly accounts: readonly IpadWechatAccountView[];
  readonly selectedId: string | null;
  readonly onSelectAccount: (id: string) => void;
  readonly canWrite: boolean;
  readonly rescanningId: string | null;
  readonly onRescan: (account: IpadWechatAccountView) => void | Promise<void>;
  readonly onStartAccount: (account: IpadWechatAccountView) => void | Promise<void>;
  readonly onOpenAdd: () => void;
  readonly onOpenChat: (accountId: string) => void;
  readonly i18n: PluginUiText;
}

export function QrLoginPanel({
  accounts,
  selectedId,
  onSelectAccount,
  canWrite,
  rescanningId,
  onRescan,
  onStartAccount,
  onOpenAdd,
  onOpenChat,
  i18n,
}: QrLoginPanelProps) {
  const { t } = i18n;
  const [now, setNow] = useState(() => Date.now());
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  const selectedAccount =
    accounts.find((acc) => acc.id === selectedId) ??
    accounts.find((acc) => Boolean(acc.qrChallenge || acc.verifyChallenge)) ??
    accounts.find((acc) => acc.phase === 'awaiting_assist' || acc.phase === 'starting') ??
    accounts[0];

  const qrExpiresAt = selectedAccount?.qrChallenge?.expiresAt;
  useEffect(() => {
    if (!qrExpiresAt) return;
    setNow(Date.now());
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [qrExpiresAt]);

  const handleCopyVerifyLink = async (url: string) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setCopiedUrl(url);
        setTimeout(() => setCopiedUrl((curr) => (curr === url ? null : curr)), 2000);
      }
    } catch {
      // Clipboard API unavailable in restricted contexts; link remains selectable in UI.
    }
  };

  if (accounts.length === 0) {
    return (
      <Section
        title={t('扫码登录工作台')}
        description={t('扫描二维码完成个人微信登录；二维码过期后可一键重新获取')}
      >
        <Card>
          <CardContent className="p-6">
            <ContentStack gap="stack" align="center" className="text-center">
              <QrCode className="size-8 text-muted-foreground" aria-hidden="true" />
              <div className="space-y-1">
                <p className="text-body font-medium">{t('当前暂无微信 iPad 账号，请先添加一个账号并扫码登录')}</p>
              </div>
              {canWrite ? (
                <Button type="button" variant="primary" onClick={onOpenAdd}>
                  {t('添加微信账号')}
                </Button>
              ) : null}
            </ContentStack>
          </CardContent>
        </Card>
      </Section>
    );
  }

  const qr = selectedAccount?.qrChallenge;
  const verify = selectedAccount?.verifyChallenge;
  const remainingMs = qr?.expiresAt ? Math.max(0, qr.expiresAt - now) : 0;
  const isExpired = Boolean(qr?.expiresAt && remainingMs <= 0);
  const isBusy = Boolean(selectedAccount && rescanningId === selectedAccount.id);

  return (
    <Section
      title={t('扫码登录工作台')}
      description={t('扫描二维码完成个人微信登录；二维码过期后可一键重新获取')}
      actions={
        accounts.length > 1 ? (
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('选择扫码账号')}>
            {accounts.map((acc) => (
              <Chip
                key={acc.id}
                pressed={selectedAccount?.id === acc.id}
                onClick={() => onSelectAccount(acc.id)}
              >
                {acc.id}
              </Chip>
            ))}
          </div>
        ) : undefined
      }
    >
      {verify ? (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="size-5 text-warn" aria-hidden="true" />
                {verify.title}
              </CardTitle>
              <Badge variant="warning">{t('需要设备安全验证')}</Badge>
            </div>
            {verify.shortHelp ? <CardDescription>{verify.shortHelp}</CardDescription> : null}
          </CardHeader>
          <CardContent className="space-y-4">
            {verify.warning ? (
              <Alert variant="warning">
                <AlertTriangle className="size-4" aria-hidden="true" />
                <AlertDescription>{verify.warning}</AlertDescription>
              </Alert>
            ) : null}
            {verify.steps.length > 0 ? (
              <ol className="list-decimal pl-5 space-y-1 text-body text-foreground">
                {verify.steps.map((stepText, idx) => (
                  <li key={`${idx}-${stepText}`}>{stepText}</li>
                ))}
              </ol>
            ) : null}
            {verify.linkUrl ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button asChild variant="primary">
                  <a href={verify.linkUrl} target="_blank" rel="noopener noreferrer">
                    <ExternalLink className="size-4" aria-hidden="true" />
                    {verify.linkLabel || t('打开验证页')}
                  </a>
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => void handleCopyVerifyLink(verify.linkUrl!)}
                >
                  {copiedUrl === verify.linkUrl ? (
                    <>
                      <Check className="size-4" aria-hidden="true" />
                      {t('已复制')}
                    </>
                  ) : (
                    <>
                      <Copy className="size-4" aria-hidden="true" />
                      {t('复制验证链接')}
                    </>
                  )}
                </Button>
                {canWrite && selectedAccount ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isBusy}
                    onClick={() => void onRescan(selectedAccount)}
                  >
                    <RefreshCw className="size-4" aria-hidden="true" />
                    {isBusy ? t('重新生成中…') : t('重新扫码')}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : qr && selectedAccount ? (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle>{qr.title}</CardTitle>
                <InlineCode>{selectedAccount.id}</InlineCode>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {isExpired ? (
                  <Badge variant="destructive">{t('二维码已过期')}</Badge>
                ) : qr.phase === 'scanned' ? (
                  <Badge variant="warning">{t('已扫码，请在手机确认')}</Badge>
                ) : qr.phase === 'verifying' ? (
                  <StatusDot tone="progress">{t('正在验证登录')}</StatusDot>
                ) : (
                  <StatusDot tone="progress">{t('等待扫码登录')}</StatusDot>
                )}
                {qr.expiresAt ? (
                  <Badge variant={isExpired ? 'destructive' : 'neutral'} className="tabular-nums">
                    {t('剩余有效期')}: {formatCountdown(remainingMs)}
                  </Badge>
                ) : null}
              </div>
            </div>
            <CardDescription>{qr.detail || t('打开手机微信扫描下方二维码，并在手机端确认登录')}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap items-center gap-6">
              <MediaPreview src={qr.qrImage} alt={`${selectedAccount.id} ${t('微信扫码登录')}`} />
              <div className="min-w-0 flex-1 space-y-4">
                <div className="space-y-1">
                  <p className="text-body text-foreground">
                    1. {t('打开手机微信扫描下方二维码，并在手机端确认登录')}
                  </p>
                  {selectedAccount.dataDir ? (
                    <p className="text-label text-muted-foreground">
                      {t('SDK 目录')}: <InlineCode>{selectedAccount.dataDir}</InlineCode>
                    </p>
                  ) : null}
                </div>
                {selectedAccount.lastErrorMessage ? (
                  <Alert variant="destructive">
                    <AlertTriangle className="size-4" aria-hidden="true" />
                    <AlertDescription>{selectedAccount.lastErrorMessage}</AlertDescription>
                  </Alert>
                ) : null}
                {canWrite ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant={isExpired ? 'primary' : 'secondary'}
                      disabled={isBusy}
                      onClick={() => void onRescan(selectedAccount)}
                    >
                      <RefreshCw className="size-4" aria-hidden="true" />
                      {isBusy ? t('重新生成中…') : t('重新扫码')}
                    </Button>
                  </div>
                ) : null}
              </div>
            </div>
          </CardContent>
        </Card>
      ) : selectedAccount?.online ? (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle>{t('当前账号已在线')}</CardTitle>
                <InlineCode>{selectedAccount.id}</InlineCode>
              </div>
              <StatusDot tone="ok">
                {selectedAccount.wxid ? t('已登录，wxid：{0}', selectedAccount.wxid) : t('在线')}
              </StatusDot>
            </div>
            <CardDescription>{t('微信设备已完成登录，可直接进入会话测试消息收发')}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="primary" onClick={() => onOpenChat(selectedAccount.id)}>
              {t('进入对话')}
            </Button>
            {canWrite ? (
              <Button
                type="button"
                variant="secondary"
                disabled={isBusy}
                onClick={() => void onRescan(selectedAccount)}
              >
                <RefreshCw className="size-4" aria-hidden="true" />
                {isBusy ? t('重新生成中…') : t('重新扫码')}
              </Button>
            ) : null}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle>{t('尚未生成二维码')}</CardTitle>
                {selectedAccount ? <InlineCode>{selectedAccount.id}</InlineCode> : null}
              </div>
              {selectedAccount ? (
                <Badge variant={selectedAccount.phase === 'failed' ? 'destructive' : 'neutral'}>
                  {selectedAccount.loginStepTitle ||
                    (selectedAccount.phase === 'failed'
                      ? t('登录失败')
                      : selectedAccount.phase === 'starting'
                        ? t('启动中')
                        : t('已停用'))}
                </Badge>
              ) : null}
            </div>
            <CardDescription>{t('点击「启动并扫码」启动账号，或等待 SDK 生成登录二维码')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {selectedAccount?.lastErrorMessage ? (
              <Alert variant="destructive">
                <AlertTriangle className="size-4" aria-hidden="true" />
                <AlertTitle>{t('最近异常')}</AlertTitle>
                <AlertDescription>{selectedAccount.lastErrorMessage}</AlertDescription>
              </Alert>
            ) : null}
            {canWrite && selectedAccount ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="primary"
                  disabled={isBusy}
                  onClick={() =>
                    void (selectedAccount.running
                      ? onRescan(selectedAccount)
                      : onStartAccount(selectedAccount))
                  }
                >
                  <QrCode className="size-4" aria-hidden="true" />
                  {selectedAccount.running ? t('重新扫码') : t('启动并扫码')}
                </Button>
              </div>
            ) : null}
          </CardContent>
        </Card>
      )}
    </Section>
  );
}
