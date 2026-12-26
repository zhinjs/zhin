import React, { useEffect, useState } from 'react';
import type { WorkbenchI18n } from './workbench.js';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
  CodeText,
  ContentStack,
  EmptyState,
  KeyValueList,
  QrStageCard,
  StatusBadge,
  type KeyValueItem,
  type QrStageStatus,
} from '@zhin.js/ui';
import {
  IconCheckCircle,
  IconCopy,
  IconExternalLink,
  IconMessage,
  IconPlay,
  IconPlus,
  IconQrCode,
  IconRefresh,
  IconShield,
  IconWifi,
  IconWrench,
} from './icons.js';
import { resolveQrPreviewSrc } from './qr-code.js';
import {
  accountChatHref,
  accountStatusMeta,
  formatCountdown,
  navigateTo,
  type ConnectionTestResult,
  type IpadWechatAccountView,
} from './workbench.js';

export interface QrLoginPanelProps {
  readonly accounts: readonly IpadWechatAccountView[];
  readonly selectedAccount: IpadWechatAccountView | null;
  readonly canWrite: boolean;
  readonly canAdd: boolean;
  readonly busyId: string | null;
  readonly testingId: string | null;
  readonly testFeedback?: Readonly<{ readonly ok: boolean; readonly message: string }>;
  readonly onRefreshQr: (account: IpadWechatAccountView) => void | Promise<void>;
  readonly onCancelQr: (account: IpadWechatAccountView) => void | Promise<void>;
  readonly onStartAccount: (account: IpadWechatAccountView) => void | Promise<void>;
  readonly onTestConnection: (account: IpadWechatAccountView) => void | Promise<void>;
  readonly onEdit: (account: IpadWechatAccountView) => void;
  readonly onOpenAdd: () => void;
  readonly i18n: WorkbenchI18n;
}

export function QrLoginPanel({
  accounts,
  selectedAccount,
  canWrite,
  canAdd,
  busyId,
  testingId,
  testFeedback,
  onRefreshQr,
  onCancelQr,
  onStartAccount,
  onTestConnection,
  onEdit,
  onOpenAdd,
  i18n,
}: QrLoginPanelProps) {
  const { t } = i18n;
  const [now, setNow] = useState(() => Date.now());
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  const qrExpiresAt = selectedAccount?.qrChallenge?.expiresAt;
  useEffect(() => {
    if (!qrExpiresAt) return;
    setNow(Date.now());
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1_000);
    return () => clearInterval(timer);
  }, [qrExpiresAt]);

  const handleCopyVerifyLink = async (url: string) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setCopiedUrl(url);
        setTimeout(() => setCopiedUrl((curr) => (curr === url ? null : curr)), 2_000);
      }
    } catch {
      // Clipboard API unavailable in restricted contexts; link remains selectable in UI.
    }
  };

  if (accounts.length === 0 || !selectedAccount) {
    return (
      <EmptyState
        illustration="messages"
        title={t('等待接入首个 iPad 微信号')}
        description={t('新增账号后，这里将居中呈现二维码取景框、设备安全验证以及在线状态控制台。')}
        action={
          canAdd
            ? { label: t('创建首个微信账号'), variant: 'soft', onSelect: onOpenAdd }
            : undefined
        }
      />
    );
  }

  const qr = selectedAccount.qrChallenge;
  const verify = selectedAccount.verifyChallenge;
  const remainingMs = qr?.expiresAt ? Math.max(0, qr.expiresAt - now) : 0;
  const isExpired = Boolean(qr?.expiresAt && remainingMs <= 0);
  const isBusy = busyId === selectedAccount.id;
  const isTesting = testingId === selectedAccount.id;

  if (verify) {
    const verifyQrSrc = verify.linkUrl ? resolveQrPreviewSrc(verify.linkUrl) : null;
    return (
      <QrStageCard
        status={{ label: t('需要设备安全验证'), tone: 'warning', pulse: true }}
        title={`${selectedAccount.id} · ${t(verify.title)}`}
        description={verify.shortHelp || t('打开手机微信扫描下方二维码，并在手机端确认登录')}
        qrContent={
          verifyQrSrc ? (
            <img src={verifyQrSrc} alt={`${selectedAccount.id} ${t(verify.title)}`} />
          ) : (
            <div className="zhin-ipad-qr-non-qr">
              <IconShield />
              <span className="zhin-ipad-qr-non-qr-label">{t('需要设备安全验证')}</span>
              <span className="zhin-ipad-qr-non-qr-sub">{t('打开验证页')}</span>
            </div>
          )
        }
        countdown={t('需要设备安全验证')}
        actions={
          <div className="zhin-ipad-qr-btn-row">
            {verify.linkUrl ? (
              <>
                <Button asChild variant="primary" size="sm">
                  <a
                    href={verify.linkUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="console-touch"
                  >
                    <IconExternalLink />
                    {verify.linkLabel || t('打开验证页')}
                  </a>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleCopyVerifyLink(verify.linkUrl!)}
                >
                  <IconCopy />
                  {copiedUrl === verify.linkUrl ? t('已复制') : t('复制验证链接')}
                </Button>
              </>
            ) : null}
            {canWrite ? (
              <>
                <Button
                  type="button"
                  variant="soft"
                  size="sm"
                  disabled={isBusy}
                  aria-busy={isBusy || undefined}
                  onClick={() => void onRefreshQr(selectedAccount)}
                >
                  <IconRefresh />
                  {isBusy ? t('重新生成中…') : t('重新扫码')}
                </Button>
                <Button
                  type="button"
                  variant="destructive-outline"
                  size="sm"
                  disabled={isBusy}
                  onClick={() => void onCancelQr(selectedAccount)}
                >
                  {t('取消扫码')}
                </Button>
              </>
            ) : null}
          </div>
        }
        footer={
          verify.warning || verify.steps.length > 0 ? (
            <div className="zhin-ipad-stage-footer">
              {verify.warning ? (
                <Alert variant="warning">
                  <AlertDescription>{verify.warning}</AlertDescription>
                </Alert>
              ) : null}
              {verify.steps.length > 0 ? (
                <ol className="zhin-ipad-steps">
                  {verify.steps.map((stepText, idx) => (
                    <li key={`${idx}-${stepText}`}>{stepText}</li>
                  ))}
                </ol>
              ) : null}
            </div>
          ) : undefined
        }
      />
    );
  }

  if (qr) {
    const qrStatus: QrStageStatus = isExpired
      ? { label: t('二维码已过期'), tone: 'danger', pulse: false }
      : qr.phase === 'scanned'
        ? { label: t('已扫码，请在手机确认'), tone: 'warning', pulse: true }
        : qr.phase === 'verifying'
          ? { label: t('正在验证登录'), tone: 'warning', pulse: true }
          : { label: t('等待扫码登录'), tone: 'warning', pulse: true };

    return (
      <QrStageCard
        status={qrStatus}
        title={`${selectedAccount.id} · ${t(qr.title)}`}
        description={qr.detail || t('打开手机微信扫描下方二维码，并在手机端确认登录')}
        qrContent={<img src={qr.qrImage} alt={`${selectedAccount.id} ${t('微信扫码登录')}`} />}
        countdown={
          qr.expiresAt
            ? `${t('剩余有效期')}: ${formatCountdown(remainingMs)}`
            : t('等待扫码登录')
        }
        actions={
          canWrite ? (
            <div className="zhin-ipad-qr-btn-row">
              <Button
                type="button"
                variant={isExpired ? 'primary' : 'outline'}
                size="sm"
                disabled={isBusy}
                aria-busy={isBusy || undefined}
                onClick={() => void onRefreshQr(selectedAccount)}
              >
                <IconRefresh />
                {isBusy ? t('重新生成中…') : t('重新扫码')}
              </Button>
              <Button
                type="button"
                variant="destructive-outline"
                size="sm"
                disabled={isBusy}
                onClick={() => void onCancelQr(selectedAccount)}
              >
                {t('取消扫码')}
              </Button>
            </div>
          ) : undefined
        }
        footer={
          selectedAccount.lastErrorMessage || selectedAccount.dataDir || testFeedback ? (
            <div className="zhin-ipad-stage-footer">
              {selectedAccount.lastErrorMessage ? (
                <Alert variant="destructive">
                  <AlertDescription>{selectedAccount.lastErrorMessage}</AlertDescription>
                </Alert>
              ) : null}
              {testFeedback ? (
                <Alert variant={testFeedback.ok ? 'success' : 'destructive'}>
                  <AlertDescription>{testFeedback.message}</AlertDescription>
                </Alert>
              ) : null}
              {selectedAccount.dataDir ? (
                <div className="zhin-ipad-pills">
                  <Badge variant="neutral">{`${t('SDK 目录')}: ${selectedAccount.dataDir}`}</Badge>
                </div>
              ) : null}
            </div>
          ) : undefined
        }
      />
    );
  }

  if (!selectedAccount.online) {
    const meta = accountStatusMeta(selectedAccount, i18n);
    const standbyStatus: QrStageStatus = {
      label: meta.label,
      tone: meta.railTone,
      pulse: meta.pulse,
    };

    return (
      <QrStageCard
        status={standbyStatus}
        title={`${selectedAccount.id} · ${t('尚未生成二维码')}`}
        description={t('点击「启动并扫码」启动账号，等待 SDK 下发登录二维码或自动恢复在线会话')}
        qrContent={
          <div className="zhin-ipad-qr-non-qr">
            <IconQrCode />
            <span className="zhin-ipad-qr-non-qr-label">{standbyStatus.label}</span>
            <span className="zhin-ipad-qr-non-qr-sub">{t('触发登录后将在此显示实时二维码')}</span>
          </div>
        }
        countdown={
          selectedAccount.startAttempt > 0
            ? t('重试次数 {0}', { 0: selectedAccount.startAttempt })
            : t('准备就绪 · 等待启动或重连')
        }
        actions={
          <div className="zhin-ipad-qr-btn-row">
            {canWrite ? (
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={isBusy}
                aria-busy={isBusy || undefined}
                onClick={() =>
                  void (selectedAccount.running
                    ? onRefreshQr(selectedAccount)
                    : onStartAccount(selectedAccount))
                }
              >
                {selectedAccount.running ? <IconRefresh /> : <IconPlay />}
                {isBusy
                  ? t('重新生成中…')
                  : selectedAccount.running
                    ? t('重新扫码')
                    : t('启动并扫码')}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="soft"
              size="sm"
              disabled={isTesting}
              aria-busy={isTesting || undefined}
              onClick={() => void onTestConnection(selectedAccount)}
            >
              <IconWifi />
              {isTesting ? t('探测中…') : t('连通测试')}
            </Button>
            {canWrite ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onEdit(selectedAccount)}
              >
                <IconWrench />
                {t('编辑配置')}
              </Button>
            ) : null}
          </div>
        }
        footer={
          selectedAccount.lastErrorMessage || testFeedback || selectedAccount.dataDir ? (
            <div className="zhin-ipad-stage-footer">
              {selectedAccount.lastErrorMessage ? (
                <Alert variant="destructive">
                  <AlertDescription>{selectedAccount.lastErrorMessage}</AlertDescription>
                </Alert>
              ) : null}
              {testFeedback ? (
                <Alert variant={testFeedback.ok ? 'success' : 'destructive'}>
                  <AlertDescription>{testFeedback.message}</AlertDescription>
                </Alert>
              ) : null}
              <div className="zhin-ipad-pills">
                <Badge variant="info">{selectedAccount.transportLabel || selectedAccount.transportState || 'idle'}</Badge>
                {selectedAccount.dataDir ? <Badge variant="neutral">{selectedAccount.dataDir}</Badge> : null}
              </div>
            </div>
          ) : undefined
        }
      />
    );
  }

  const chatHref = accountChatHref(selectedAccount.id);
  const prefixDisplay =
    selectedAccount.commandPrefix === undefined ? (
      <span className="zhin-ipad-muted-meta">{t('继承全局默认')}</span>
    ) : selectedAccount.commandPrefix === '' ? (
      <span className="zhin-ipad-muted-meta">{t('无前缀（空）')}</span>
    ) : (
      <CodeText>{selectedAccount.commandPrefix}</CodeText>
    );

  const kvItems: KeyValueItem[] = [
    { key: 'id', label: t('账号 ID'), value: <CodeText>{selectedAccount.id}</CodeText> },
    {
      key: 'wxid',
      label: t('微信 ID (wxid)'),
      value: selectedAccount.wxid
        ? <CodeText>{selectedAccount.wxid}</CodeText>
        : <span className="zhin-ipad-muted-meta">{t('未绑定 (扫码后写入)')}</span>,
    },
    {
      key: 'transport',
      label: t('设备链路'),
      value: selectedAccount.transportLabel || selectedAccount.transportState || 'open',
    },
    { key: 'prefix', label: t('命令前缀'), value: prefixDisplay },
    { key: 'phase', label: t('登录阶段'), value: selectedAccount.loginStepTitle || selectedAccount.phase },
    ...(selectedAccount.dataDir
      ? [{ key: 'dataDir', label: t('SDK 目录'), value: <CodeText>{selectedAccount.dataDir}</CodeText> }]
      : []),
  ];

  return (
    <Card>
      <CardHeader>
        <div className="zhin-ipad-toolbar">
          <CardTitle>
            <span className="zhin-ipad-pills">
              <IconCheckCircle />
              <span>{t('在线身份与设备链路')}</span>
            </span>
          </CardTitle>
          <div className="zhin-ipad-pills">
            <StatusBadge status="ok">{t('已连接在线')}</StatusBadge>
            {selectedAccount.wxid ? <Badge variant="info">{selectedAccount.wxid}</Badge> : null}
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <ContentStack gap="stack">
          <p className="zhin-ipad-muted-meta">{t('微信设备已完成登录，可直接进入会话或随时发起连通探测')}</p>
          <KeyValueList items={kvItems} columns={3} />
          {selectedAccount.lastErrorMessage ? (
            <Alert variant="destructive">
              <AlertDescription>{selectedAccount.lastErrorMessage}</AlertDescription>
            </Alert>
          ) : null}
          {testFeedback ? (
            <Alert variant={testFeedback.ok ? 'success' : 'destructive'}>
              <AlertDescription>{testFeedback.message}</AlertDescription>
            </Alert>
          ) : null}
        </ContentStack>
      </CardContent>
      <CardFooter>
        <div className="zhin-ipad-row-actions">
          <Button asChild variant="outline" size="sm">
            <a
              href={chatHref}
              className="console-touch"
              onClick={(e) => {
                if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                  e.preventDefault();
                  navigateTo(chatHref);
                }
              }}
            >
              <IconMessage />
              {t('进入对话')}
            </a>
          </Button>
          <Button
            type="button"
            variant="soft"
            size="sm"
            disabled={isTesting}
            aria-busy={isTesting || undefined}
            onClick={() => void onTestConnection(selectedAccount)}
          >
            <IconWifi />
            {isTesting ? t('探测中…') : t('连通测试')}
          </Button>
          {canWrite ? (
            <>
              <Button
                type="button"
                variant="soft"
                size="sm"
                disabled={isBusy}
                aria-busy={isBusy || undefined}
                onClick={() => void onRefreshQr(selectedAccount)}
              >
                <IconQrCode />
                {isBusy ? t('重新生成中…') : t('重新扫码')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onEdit(selectedAccount)}
              >
                <IconWrench />
                {t('编辑配置')}
              </Button>
            </>
          ) : null}
        </div>
      </CardFooter>
    </Card>
  );
}
