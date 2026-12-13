import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, Copy, Link2, Radio } from 'lucide-react';
import type { PluginUiText } from '@zhin.js/client';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CodeText,
  ContentStack,
  FormField,
  Grid,
  Input,
  Segmented,
} from '@zhin.js/console-ui';
import {
  DEFAULT_WEBHOOK_PATH,
  buildWebhookUrl,
  defaultPreviewOrigin,
  type SlackAccountView,
  type SlackMode,
} from './workbench.js';

export interface OnboardingGuidePanelProps {
  readonly accounts: readonly SlackAccountView[];
  readonly selectedWebhookPath?: string;
  readonly i18n: PluginUiText;
}

export function OnboardingGuidePanel({
  accounts,
  selectedWebhookPath,
  i18n,
}: OnboardingGuidePanelProps) {
  const { t } = i18n;
  const fieldId = useId();
  const [guideMode, setGuideMode] = useState<SlackMode>(() =>
    accounts.some((acc) => acc.mode === 'http') ? 'http' : 'socket',
  );
  const [previewOrigin, setPreviewOrigin] = useState<string>(defaultPreviewOrigin);
  const [previewPath, setPreviewPath] = useState<string>(
    () => selectedWebhookPath || DEFAULT_WEBHOOK_PATH,
  );
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (selectedWebhookPath) {
      setPreviewPath(selectedWebhookPath);
    }
  }, [selectedWebhookPath]);

  useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
  }, []);

  const fullCallbackUrl = buildWebhookUrl(previewOrigin, previewPath);

  const handleCopy = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(fullCallbackUrl);
        setCopied(true);
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => setCopied(false), 2000);
      }
    } catch {
      // Clipboard API unavailable; CodeText remains selectable.
    }
  };

  return (
    <ContentStack gap="stack">
      <ContentStack direction="row" gap="stack" align="center" justify="between" wrap>
        <ContentStack gap="tight">
          <span className="text-md font-medium text-foreground">{t('双轨接入与回调预览')}</span>
          <span className="text-sm text-muted-foreground">
            {t('按步骤完成 Slack App 配置，实时生成并复制 Event Subscriptions 回调地址')}
          </span>
        </ContentStack>
        <Segmented
          aria-label={t('接入模式指引')}
          value={guideMode}
          onValueChange={(val) => setGuideMode(val === 'http' ? 'http' : 'socket')}
          options={[
            { value: 'socket', label: t('Socket Mode') },
            { value: 'http', label: t('Events API') },
          ]}
        />
      </ContentStack>

      <Grid min="22rem">
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2">
                <Radio className="size-4 text-primary" aria-hidden="true" />
                {guideMode === 'socket'
                  ? t('Socket Mode（推荐，xapp- + xoxb-）')
                  : t('Events API（HTTP 公网回调）')}
              </CardTitle>
              <Badge variant={guideMode === 'socket' ? 'success' : 'info'}>
                {guideMode === 'socket' ? 'Socket Mode' : 'Events API'}
              </Badge>
            </div>
            <CardDescription>{t('接入模式指引')}</CardDescription>
          </CardHeader>
          <CardContent>
            <ContentStack gap="stack">
              <div className="rounded-sub bg-sunken p-3 flex flex-col gap-1">
                <p className="text-body font-medium">
                  {t('步骤 1 · 创建 Slack App 并获取 Bot Token (xoxb-)')}
                </p>
                <p className="text-label text-muted-foreground">
                  {t('在 api.slack.com/apps 创建应用，进入「OAuth & Permissions」配置 Bot Token Scopes（如 chat:write、channels:history、groups:history、im:history、app_mentions:read、users:read、reactions:write），安装到 Workspace 后复制 xoxb- 开头的 Bot User OAuth Token。')}
                </p>
              </div>

              <div className="rounded-sub bg-sunken p-3 flex flex-col gap-1">
                <p className="text-body font-medium">
                  {guideMode === 'socket'
                    ? t('步骤 2 · 开启 Socket Mode（免公网推荐）')
                    : t('步骤 2 · 配置 HTTP Events API 回调')}
                </p>
                <p className="text-label text-muted-foreground">
                  {guideMode === 'socket'
                    ? t('进入「Settings → Socket Mode」启用 Socket Mode，创建带 connections:write 权限的 App-Level Token（xapp-...），并在「Event Subscriptions」订阅 message.channels、message.groups、message.im 与 app_mention。Zhin 会主动建立 WSS 长连接，无需公网域名。')
                    : t('关闭 Socket Mode，从「Basic Information → App Credentials」复制 Signing Secret 校验签名，并将下方生成的回调地址填入「Event Subscriptions / Interactivity / Slash Commands」Request URL（需公网 HTTPS）。')}
                </p>
              </div>

              <div className="rounded-sub bg-sunken p-3 flex flex-col gap-1">
                <p className="text-body font-medium">{t('步骤 3 · 设置日志级别与验证对话')}</p>
                <p className="text-label text-muted-foreground">
                  {t('按需选择 Slack SDK 日志级别（error / warn / info / debug）与命令前缀，保存启动后点击工作台顶部的「进入对话」直达工作区测试。')}
                </p>
              </div>
            </ContentStack>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Link2 className="size-4 text-primary" aria-hidden="true" />
              {t('Webhook Request URL 实时预览')}
            </CardTitle>
            <CardDescription>
              {t('完整 Request URL（填入 Slack Event Subscriptions / Interactivity）')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ContentStack gap="stack">
              {guideMode === 'socket' ? (
                <Alert>
                  <AlertDescription>
                    {t('当前处于 Socket Mode 指引：Socket Mode 无需公网 Request URL；若使用 HTTP Events / Slash Commands 可随时复制此地址')}
                  </AlertDescription>
                </Alert>
              ) : null}

              <Grid min="14rem">
                <FormField label={t('实例对外访问地址 (Origin)')} htmlFor={`${fieldId}-origin`}>
                  <Input
                    id={`${fieldId}-origin`}
                    value={previewOrigin}
                    placeholder="https://bot.example.com"
                    onChange={(e) => setPreviewOrigin(e.target.value)}
                  />
                </FormField>
                <FormField label={t('HTTP Events 回调路径')} htmlFor={`${fieldId}-path`}>
                  <Input
                    id={`${fieldId}-path`}
                    value={previewPath}
                    placeholder={DEFAULT_WEBHOOK_PATH}
                    onChange={(e) => setPreviewPath(e.target.value)}
                  />
                </FormField>
              </Grid>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-sub p-3 bg-sunken">
                <CodeText className="min-w-0 flex-1 break-all">{fullCallbackUrl}</CodeText>
                <Button
                  type="button"
                  variant={copied ? 'secondary' : 'primary'}
                  size="sm"
                  onClick={() => void handleCopy()}
                  className="console-touch"
                >
                  {copied ? (
                    <>
                      <Check className="size-4" aria-hidden="true" />
                      {t('已复制')}
                    </>
                  ) : (
                    <>
                      <Copy className="size-4" aria-hidden="true" />
                      {t('复制回调地址')}
                    </>
                  )}
                </Button>
              </div>
            </ContentStack>
          </CardContent>
        </Card>
      </Grid>
    </ContentStack>
  );
}
