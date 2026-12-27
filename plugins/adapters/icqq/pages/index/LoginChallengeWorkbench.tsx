import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  ContentStack,
  Disclosure,
  FormField,
  Input,
  QrStageCard,
  type QrStageStatus,
} from '@zhin.js/ui';
import { useIcqqText, type IcqqText } from './i18n.js';
import {
  IconCopy,
  IconExternalLink,
  IconMessage,
  IconQrCode,
  IconRefresh,
  IconShield,
} from './icons.js';
import {
  LOGIN_CAPTCHA_MESSAGE_TYPE,
  captchaHelperOrigin,
  createCaptchaNonce,
  extractSliderTicket,
  formatCountdownSec,
  formatTimestamp,
  parseCaptchaHelperMessage,
  resolveCaptchaHelperUrl,
} from './rpc.js';
import type {
  LegacyLoginTask,
  LoginChallenge,
  LoginChallengeAction,
  LoginChallengeBlock,
  LoginFlow,
} from './types.js';

export interface LoginChallengeWorkbenchProps {
  readonly flows: readonly LoginFlow[];
  readonly legacyTasks: readonly LegacyLoginTask[];
  readonly busyKey: string | null;
  readonly nowMs: number;
  readonly onSubmitAction: (params: {
    readonly taskId: string;
    readonly endpointKey: string;
    readonly endpointIdentity?: LoginFlow['endpointIdentity'];
    readonly actionId: string;
    readonly inputValue?: string;
    readonly inputKind?: 'code' | 'ticket' | 'text';
    readonly legacyType?: LegacyLoginTask['type'];
  }) => Promise<void>;
  readonly onCancelLogin: (params: {
    readonly taskId: string;
    readonly endpointIdentity?: LoginFlow['endpointIdentity'];
  }) => Promise<void>;
  readonly onRefreshChallenge: (endpointKey: string) => Promise<void>;
  readonly onRelogin: (endpointKey: string) => Promise<void>;
  readonly onLoadFullFlow?: (flowId: string, endpointKey: string) => Promise<void>;
}

function challengeKindLabel(kind: string, t: IcqqText): string {
  switch (kind) {
    case 'qrcode': return t('扫码登录');
    case 'slider': return t('滑块验证码');
    case 'sms': return t('短信验证码');
    case 'device': return t('设备锁验证');
    case 'auth': return t('身份设备验证');
    case 'link_verify': return t('链接验证');
    case 'confirm': return t('登录确认');
    default: return t('登录验证');
  }
}

function stepStatusBadge(status: string, t: IcqqText): { readonly label: string; readonly tone: 'ok' | 'warn' | 'danger' | 'progress' | 'neutral' } {
  if (status === 'done') return { label: t('已完成'), tone: 'ok' };
  if (status === 'active') return { label: t('进行中'), tone: 'progress' };
  if (status === 'failed') return { label: t('失败'), tone: 'danger' };
  return { label: t('已跳过'), tone: 'neutral' };
}

function isSafeDisplayImage(src: unknown): src is string {
  if (typeof src !== 'string') return false;
  return src.startsWith('data:image/') || src.startsWith('https://') || src.startsWith('http://');
}

function resolveFlowStageStatus(flow: LoginFlow, challenge: LoginChallenge | undefined, expired: boolean, t: IcqqText): QrStageStatus {
  if (flow.state === 'failed') return { label: t('验证失败'), tone: 'danger', pulse: false };
  if (expired) return { label: t('验证已过期'), tone: 'danger', pulse: false };
  switch (challenge?.kind) {
    case 'qrcode':
      return { label: t('等待手机 QQ 扫码'), tone: 'warning', pulse: true };
    case 'slider':
      return { label: t('等待滑块安全验证'), tone: 'warning', pulse: true };
    case 'sms':
      return { label: t('等待短信验证码'), tone: 'warning', pulse: true };
    case 'device':
    case 'auth':
      return { label: t('等待设备锁授权'), tone: 'warning', pulse: true };
    default:
      return { label: t('等待登录确认'), tone: 'warning', pulse: true };
  }
}

function renderNonQrVisual(kind: string | undefined, t: IcqqText) {
  if (kind === 'slider' || kind === 'device' || kind === 'auth') {
    return (
      <div className="zhin-icqq-qr-non-qr">
        <IconShield />
        <span className="zhin-icqq-qr-non-qr-label">{challengeKindLabel(kind, t)}</span>
        <span className="zhin-icqq-qr-non-qr-sub">{t('请在下方内联输入或开启辅助页')}</span>
      </div>
    );
  }
  if (kind === 'sms' || kind === 'link_verify' || kind === 'confirm') {
    return (
      <div className="zhin-icqq-qr-non-qr">
        <IconMessage />
        <span className="zhin-icqq-qr-non-qr-label">{challengeKindLabel(kind, t)}</span>
        <span className="zhin-icqq-qr-non-qr-sub">{t('请在下方直接完成验证动作')}</span>
      </div>
    );
  }
  return (
    <div className="zhin-icqq-qr-non-qr">
      <IconQrCode />
      <span className="zhin-icqq-qr-non-qr-label">{t('正在准备登录舞台')}</span>
      <span className="zhin-icqq-qr-non-qr-sub">{t('等待网关下发二维码或风控挑战')}</span>
    </div>
  );
}

export function LoginChallengeWorkbench({
  flows,
  legacyTasks,
  busyKey,
  nowMs,
  onSubmitAction,
  onCancelLogin,
  onRefreshChallenge,
  onRelogin,
  onLoadFullFlow,
}: LoginChallengeWorkbenchProps) {
  const t = useIcqqText();
  const [inputs, setInputs] = useState<Readonly<Record<string, string>>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [resendCooldownUntil, setResendCooldownUntil] = useState<Readonly<Record<string, number>>>({});
  const [helperNotice, setHelperNotice] = useState<{ readonly tone: 'success' | 'warning'; readonly text: string } | null>(null);
  const pendingCaptchasRef = useRef<Map<string, {
    readonly helperOrigin: string;
    readonly taskId: string;
    readonly endpointKey: string;
  }>>(new Map());

  // Only show active flows or failed flows awaiting user intervention (skip stale online flows).
  const activeFlows = useMemo(
    () => flows.filter((flow) => {
      if (flow.state === 'active') return true;
      if (flow.state === 'failed' && flow.lastOutcome?.next && flow.lastOutcome.next !== 'none') return true;
      return false;
    }),
    [flows],
  );

  const flowTaskIds = useMemo(
    () => new Set(activeFlows.map((flow) => flow.activeTaskId).filter((id): id is string => Boolean(id))),
    [activeFlows],
  );
  const unmatchedLegacyTasks = useMemo(
    () => legacyTasks.filter((task) => !flowTaskIds.has(task.id)),
    [legacyTasks, flowTaskIds],
  );

  // Auto-load omitted QR/link challenge media when a flow holds an active challenge without media.
  useEffect(() => {
    if (!onLoadFullFlow) return;
    for (const flow of activeFlows) {
      const activeStep = flow.steps.find((s) => s.status === 'active' && s.challenge);
      const media = activeStep?.challenge?.media;
      if (media?.qrImageOmitted || media?.linkOmitted) {
        void onLoadFullFlow(flow.id, flow.endpointKey);
      }
    }
  }, [activeFlows, onLoadFullFlow]);

  // Listen for captcha helper postMessage events from our popup window cleanly.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleMessage = (event: MessageEvent) => {
      const data = event.data as {
        type?: unknown;
        nonce?: unknown;
        ticket?: unknown;
        randstr?: unknown;
        endpointKey?: unknown;
      } | null;
      if (!data || typeof data !== 'object' || data.type !== LOGIN_CAPTCHA_MESSAGE_TYPE) return;

      const nonce = typeof data.nonce === 'string' ? data.nonce : '';
      const pending = nonce ? pendingCaptchasRef.current.get(nonce) : undefined;
      if (pending) {
        const parsed = parseCaptchaHelperMessage(event, {
          helperOrigin: pending.helperOrigin,
          nonce,
        });
        if (!parsed) return;
        pendingCaptchasRef.current.delete(nonce);
        const filled = parsed.randstr ? `${parsed.ticket},${parsed.randstr}` : parsed.ticket;
        const matchedFlow = activeFlows.find((f) =>
          f.activeTaskId === pending.taskId
          && f.steps.some((s) => s.status === 'active' && s.challenge?.kind === 'slider'),
        ) ?? activeFlows.find((f) =>
          f.endpointKey === pending.endpointKey
          && f.steps.some((s) => s.status === 'active' && s.challenge?.kind === 'slider'),
        );
        const targetTaskId = matchedFlow?.activeTaskId ?? pending.taskId;
        const targetEndpointKey = matchedFlow?.endpointKey ?? pending.endpointKey;
        setInputs((prev) => ({ ...prev, [targetTaskId]: filled }));
        setHelperNotice({
          tone: 'success',
          text: t('已从验证码辅助页自动回填账号 {0} 的滑块 Ticket', targetEndpointKey),
        });
        return;
      }

      if (event.origin !== window.location.origin) return;
      if (typeof data.ticket !== 'string' || !data.ticket.trim()) return;
      const ticket = extractSliderTicket(data.ticket);
      if (!ticket) return;
      const randstr = typeof data.randstr === 'string' ? data.randstr.trim() : '';
      const filled = randstr && !/[\s,]/u.test(randstr) && !ticket.includes(',')
        ? `${ticket},${randstr}`
        : ticket;
      const sliderFlow = activeFlows.find((f) =>
        (!data.endpointKey || f.endpointKey === data.endpointKey)
        && f.steps.some((s) => s.status === 'active' && s.challenge?.kind === 'slider'),
      );
      if (sliderFlow?.activeTaskId) {
        setInputs((prev) => ({ ...prev, [sliderFlow.activeTaskId!]: filled }));
        setHelperNotice({
          tone: 'success',
          text: t('已从验证码辅助页自动回填账号 {0} 的滑块 Ticket', sliderFlow.endpointKey),
        });
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [activeFlows, t]);

  if (activeFlows.length === 0 && unmatchedLegacyTasks.length === 0) {
    return null;
  }

  const handleCopy = async (blockId: string, content: string) => {
    if (typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(content);
      setCopiedId(blockId);
      setTimeout(() => {
        setCopiedId((current) => (current === blockId ? null : current));
      }, 2_000);
    } catch {
      // Clipboard blocked in non-HTTPS contexts
    }
  };

  const renderChallengeBlocks = (blocks: readonly LoginChallengeBlock[] | undefined) => {
    if (!blocks?.length) return null;
    return (
      <ContentStack gap="tight">
        {blocks.map((block, index) => {
          if (block.kind === 'note') {
            return (
              <Alert key={block.id ?? `note-${index}`} variant={block.tone === 'warning' ? 'warning' : 'default'}>
                <AlertDescription>{block.text}</AlertDescription>
              </Alert>
            );
          }
          if (block.kind === 'link') {
            return (
              <div key={block.id ?? `link-${index}`} className="zhin-icqq-row-actions">
                <Button asChild variant="outline" size="sm">
                  <a className="console-touch" href={block.url} target="_blank" rel="noopener noreferrer">
                    <IconExternalLink />
                    {block.label}
                  </a>
                </Button>
              </div>
            );
          }
          const blockBody = (
            <ContentStack gap="tight">
              {block.redacted ? (
                <p className="zhin-icqq-muted-meta">{t('敏感内容已省略，请刷新验证详情后查看。')}</p>
              ) : (
                <>
                  <pre className="zhin-icqq-copy-pre">{block.content}</pre>
                  <div className="zhin-icqq-row-actions">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => { void handleCopy(block.id, block.content); }}
                    >
                      <IconCopy />
                      {copiedId === block.id ? t('已复制') : t('复制{0}', block.label)}
                    </Button>
                    {block.thenOpen && (
                      <Button asChild variant="soft" size="sm">
                        <a className="console-touch" href={block.thenOpen} target="_blank" rel="noopener noreferrer">
                          <IconExternalLink />
                          {t('打开验证页面')}
                        </a>
                      </Button>
                    )}
                  </div>
                </>
              )}
            </ContentStack>
          );
          if (block.collapsed || block.sensitive) {
            return (
              <Disclosure
                key={block.id}
                summary={block.collapsedLabel ?? block.label}
                description={block.sensitive ? t('含敏感设备参数，请勿泄露') : undefined}
              >
                {blockBody}
              </Disclosure>
            );
          }
          return (
            <div key={block.id}>
              <ContentStack gap="tight">
                <span className="zhin-icqq-switch-title">{block.label}</span>
                {blockBody}
              </ContentStack>
            </div>
          );
        })}
      </ContentStack>
    );
  };

  const renderFlowCard = (flow: LoginFlow) => {
    const activeStep = flow.steps.find((s) => s.status === 'active' && s.challenge) ?? flow.steps.at(-1);
    const challenge: LoginChallenge | undefined = activeStep?.challenge;
    const taskId = flow.activeTaskId ?? activeStep?.taskId;
    const rawValue = taskId ? (inputs[taskId] ?? '') : '';
    const expiresAt = challenge?.expiresAt ?? challenge?.media?.expiresAt;
    const remainingSec = formatCountdownSec(expiresAt, nowMs);
    const expired = remainingSec !== undefined && remainingSec === 0;
    const qrSrc = challenge?.media?.qrImage;
    const submitBusy = taskId ? busyKey === `submit:${taskId}` : false;
    const refreshBusy = busyKey === `refresh:${flow.endpointKey}`;
    const reloginBusy = busyKey === `relogin:${flow.endpointKey}`;
    const cancelBusy = taskId ? busyKey === `cancel:${taskId}` : false;

    const triggerAction = async (action: LoginChallengeAction) => {
      if (!taskId) return;
      const inputKind = challenge?.input?.kind;
      let val = rawValue.trim();
      if (action.requiresInput && challenge?.input?.extract === 'ticket-json-or-url') {
        val = extractSliderTicket(val);
      }
      if (action.cooldownMs) {
        setResendCooldownUntil((prev) => ({
          ...prev,
          [`${taskId}:${action.id}`]: Date.now() + action.cooldownMs!,
        }));
      }
      await onSubmitAction({
        taskId,
        endpointKey: flow.endpointKey,
        endpointIdentity: flow.endpointIdentity,
        actionId: action.id,
        ...(action.requiresInput ? { inputValue: val } : {}),
        ...(inputKind && inputKind !== 'none' ? { inputKind } : {}),
      });
    };

    const hasFooterContent = Boolean(
      flow.steps.length > 0
      || challenge?.help?.steps?.length
      || challenge?.help?.warning
      || challenge?.blocks?.length,
    );

    return (
      <QrStageCard
        key={flow.id}
        status={resolveFlowStageStatus(flow, challenge, expired, t)}
        title={t('账号 {0} · {1}', flow.endpointKey, challenge ? challengeKindLabel(challenge.kind, t) : t('登录流程'))}
        description={
          challenge?.help?.short
          ?? (isSafeDisplayImage(qrSrc)
            ? t('请使用手机 QQ「扫一扫」扫描取景框二维码并在手机端确认登录。')
            : t('请直接在下方完成安全验证以恢复 QQ 会话。'))
        }
        qrContent={
          isSafeDisplayImage(qrSrc)
            ? <img src={qrSrc} alt={t('ICQQ 账号 {0} 登录二维码', flow.endpointKey)} />
            : renderNonQrVisual(challenge?.kind, t)
        }
        countdown={
          remainingSec !== undefined
            ? (expired
                ? t('已超时失效 · 第 {0} 次尝试', flow.attempt)
                : t('有效倒计时 {0}s · 第 {1} 次尝试', remainingSec, flow.attempt))
            : t('第 {0} 次尝试 · 更新于 {1}', flow.attempt, formatTimestamp(flow.updatedAt))
        }
        actions={
          <div className="zhin-icqq-qr-form">
            {helperNotice && (
              <Alert variant={helperNotice.tone === 'success' ? 'success' : 'warning'}>
                <AlertDescription>{helperNotice.text}</AlertDescription>
              </Alert>
            )}

            {flow.lastOutcome?.message && (
              <Alert variant={flow.lastOutcome.result === 'rejected' || flow.lastOutcome.result === 'failed' ? 'warning' : 'default'}>
                <AlertDescription>
                  {flow.lastOutcome.message}
                  {flow.lastOutcome.next === 'relogin' && t('（建议点击下方重新登录）')}
                  {flow.lastOutcome.next === 'refresh_challenge' && t('（建议刷新二维码或重试）')}
                </AlertDescription>
              </Alert>
            )}

            {challenge && (challenge.media?.captcha || challenge.media?.link) && (
              <div className="zhin-icqq-qr-btn-row">
                {challenge.media.captcha && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const captcha = challenge.media!.captcha!;
                      const helperOrigin = captchaHelperOrigin(captcha.helperUrl);
                      const origin = typeof window !== 'undefined' ? window.location.origin : '';
                      if (!helperOrigin || !origin) {
                        setHelperNotice({
                          tone: 'warning',
                          text: t('无法打开验证码辅助页：辅助页地址或当前站点来源无效'),
                        });
                        return;
                      }
                      const nonce = createCaptchaNonce();
                      try {
                        const url = resolveCaptchaHelperUrl({
                          ...captcha,
                          nonce,
                          origin,
                        });
                        if (taskId) {
                          if (pendingCaptchasRef.current.size >= 16) {
                            const oldest = pendingCaptchasRef.current.keys().next().value;
                            if (oldest !== undefined) pendingCaptchasRef.current.delete(oldest);
                          }
                          pendingCaptchasRef.current.set(nonce, {
                            helperOrigin,
                            taskId,
                            endpointKey: flow.endpointKey,
                          });
                        }
                        window.open(url, 'zhin-icqq-captcha', 'width=460,height=640');
                      } catch (caught) {
                        setHelperNotice({
                          tone: 'warning',
                          text: caught instanceof Error ? caught.message : t('无法打开验证码辅助页'),
                        });
                      }
                    }}
                  >
                    <IconShield />
                    {t('打开腾讯云滑块辅助页')}
                  </Button>
                )}
                {challenge.media.link && (
                  <Button asChild variant="outline" size="sm">
                    <a
                      className="console-touch"
                      href={challenge.media.link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <IconExternalLink />
                      {challenge.media.link.label}
                    </a>
                  </Button>
                )}
              </div>
            )}

            {challenge?.input && challenge.input.kind !== 'none' && taskId && (
              <FormField
                label={challenge.input.label}
                htmlFor={`icqq-login-input-${taskId}`}
                hint={
                  challenge.input.kind === 'ticket'
                    ? t('支持直接粘贴 ticket 字符串、JSON 响应或包含 ?ticket= 的回调链接（自动提取）')
                    : challenge.input.patternHint
                }
              >
                <Input
                  id={`icqq-login-input-${taskId}`}
                  type={challenge.input.secret ? 'password' : 'text'}
                  value={rawValue}
                  disabled={submitBusy || expired}
                  placeholder={
                    challenge.input.kind === 'ticket'
                      ? t('粘贴滑块 ticket / JSON / URL')
                      : challenge.input.kind === 'code'
                        ? t('输入 6 位短信验证码')
                        : t('请输入验证内容')
                  }
                  onChange={(e) => {
                    const next = e.target.value;
                    setInputs((prev) => ({
                      ...prev,
                      [taskId]: challenge.input?.extract === 'ticket-json-or-url' && (next.includes('{') || next.includes('ticket='))
                        ? extractSliderTicket(next)
                        : next,
                    }));
                  }}
                />
              </FormField>
            )}

            <div className="zhin-icqq-qr-btn-row">
              {challenge && taskId && challenge.actions.map((action) => {
                const cooldownKey = `${taskId}:${action.id}`;
                const cooldownUntil = resendCooldownUntil[cooldownKey] ?? 0;
                const cooldownLeft = Math.max(0, Math.ceil((cooldownUntil - nowMs) / 1000));
                const missingInput = action.requiresInput && !rawValue.trim();
                const variant = action.variant === 'danger' ? 'destructive-outline' : action.variant === 'primary' ? 'primary' : 'outline';
                return (
                  <Button
                    key={action.id}
                    type="button"
                    variant={variant}
                    size="sm"
                    disabled={submitBusy || missingInput || cooldownLeft > 0 || (expired && action.requiresInput)}
                    aria-busy={submitBusy || undefined}
                    onClick={() => { void triggerAction(action); }}
                  >
                    {cooldownLeft > 0 ? `${action.label} (${cooldownLeft}s)` : action.label}
                  </Button>
                );
              })}

              {challenge && (challenge.media?.refreshable || challenge.kind === 'qrcode') && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={refreshBusy}
                  aria-busy={refreshBusy || undefined}
                  onClick={() => { void onRefreshChallenge(flow.endpointKey); }}
                >
                  <IconRefresh />
                  {t('刷新二维码')}
                </Button>
              )}

              <Button
                type="button"
                variant={challenge ? 'soft' : 'primary'}
                size="sm"
                disabled={reloginBusy}
                aria-busy={reloginBusy || undefined}
                onClick={() => { void onRelogin(flow.endpointKey); }}
              >
                {challenge ? t('重新登录') : t('重新发起登录')}
              </Button>

              {challenge && taskId && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={cancelBusy}
                  aria-busy={cancelBusy || undefined}
                  onClick={() => { void onCancelLogin({ taskId, endpointIdentity: flow.endpointIdentity }); }}
                >
                  {t('取消验证')}
                </Button>
              )}
            </div>
          </div>
        }
        footer={
          hasFooterContent ? (
            <div className="zhin-icqq-stage-footer">
              {flow.steps.length > 0 && (
                <div className="zhin-icqq-step-list" aria-label={t('登录步骤进度')}>
                  {flow.steps.map((step) => {
                    const info = stepStatusBadge(step.status, t);
                    return (
                      <Badge key={step.id} variant={info.tone === 'ok' ? 'success' : info.tone === 'danger' ? 'destructive' : info.tone === 'progress' ? 'info' : 'neutral'}>
                        {step.title} · {info.label}
                      </Badge>
                    );
                  })}
                </div>
              )}

              {challenge?.help?.steps && challenge.help.steps.length > 0 && (
                <ol className="zhin-icqq-steps">
                  {challenge.help.steps.map((stepItem, idx) => (
                    <li key={idx}>{typeof stepItem === 'string' ? stepItem : stepItem.text}</li>
                  ))}
                </ol>
              )}

              {challenge?.help?.warning && (
                <Alert variant="warning">
                  <AlertDescription>{challenge.help.warning}</AlertDescription>
                </Alert>
              )}

              {renderChallengeBlocks(challenge?.blocks)}
            </div>
          ) : undefined
        }
      />
    );
  };

  const renderLegacyTask = (task: LegacyLoginTask) => {
    const val = inputs[task.id] ?? '';
    const image = typeof task.payload.image === 'string'
      ? task.payload.image
      : typeof task.payload.qrImage === 'string'
        ? task.payload.qrImage
        : undefined;
    const linkUrl = typeof task.payload.url === 'string' ? task.payload.url : undefined;
    const submitBusy = busyKey === `submit:${task.id}`;
    const cancelBusy = busyKey === `cancel:${task.id}`;
    const remainingSec = formatCountdownSec(task.expiresAt, nowMs);

    return (
      <QrStageCard
        key={task.id}
        status={{ label: t('待处理验证'), tone: 'warning', pulse: true }}
        title={t('账号 {0} · {1}', task.endpointKey, challengeKindLabel(task.type, t))}
        description={
          task.type === 'qrcode'
            ? t('请使用手机 QQ 扫描取景框中的二维码并点击确认。')
            : t('请在下方直接提交验证码或票据以完成登录。')
        }
        qrContent={
          isSafeDisplayImage(image)
            ? <img src={image} alt={t('ICQQ 账号 {0} 登录二维码', task.endpointKey)} />
            : renderNonQrVisual(task.type, t)
        }
        countdown={remainingSec !== undefined ? t('剩余有效期 {0}s', remainingSec) : t('等待人工验证响应')}
        actions={
          <div className="zhin-icqq-qr-form">
            {linkUrl && (
              <div className="zhin-icqq-qr-btn-row">
                <Button asChild variant="outline" size="sm">
                  <a className="console-touch" href={linkUrl} target="_blank" rel="noopener noreferrer">
                    <IconExternalLink />
                    {t('打开验证链接')}
                  </a>
                </Button>
              </div>
            )}

            {task.type !== 'qrcode' && (
              <FormField label={t('提交验证内容')} htmlFor={`legacy-task-${task.id}`}>
                <Input
                  id={`legacy-task-${task.id}`}
                  value={val}
                  placeholder={task.type === 'slider' ? t('粘贴滑块 ticket 或回调 URL') : t('输入验证码或响应值')}
                  onChange={(e) => {
                    const next = e.target.value;
                    setInputs((prev) => ({
                      ...prev,
                      [task.id]: task.type === 'slider' ? extractSliderTicket(next) : next,
                    }));
                  }}
                />
              </FormField>
            )}

            <div className="zhin-icqq-qr-btn-row">
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={submitBusy || (task.type !== 'qrcode' && !val.trim())}
                onClick={() => {
                  void onSubmitAction({
                    taskId: task.id,
                    endpointKey: task.endpointKey,
                    endpointIdentity: task.endpointIdentity,
                    actionId: task.type === 'qrcode' ? 'confirm' : 'submit',
                    inputValue: task.type === 'qrcode' ? 'done' : val.trim(),
                    legacyType: task.type,
                  });
                }}
              >
                {task.type === 'qrcode' ? t('我已扫码确认') : t('提交验证')}
              </Button>
              {task.type === 'device' && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={submitBusy}
                  onClick={() => {
                    void onSubmitAction({
                      taskId: task.id,
                      endpointKey: task.endpointKey,
                      endpointIdentity: task.endpointIdentity,
                      actionId: 'sms',
                      inputValue: 'sms',
                      legacyType: task.type,
                    });
                  }}
                >
                  {t('改用短信验证')}
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={cancelBusy}
                onClick={() => { void onCancelLogin({ taskId: task.id, endpointIdentity: task.endpointIdentity }); }}
              >
                {t('取消')}
              </Button>
            </div>
          </div>
        }
      />
    );
  };

  return (
    <ContentStack gap="stack">
      {activeFlows.map(renderFlowCard)}
      {unmatchedLegacyTasks.map(renderLegacyTask)}
    </ContentStack>
  );
}
