import React, { useEffect, useId, useRef, useState } from 'react';
import { BookOpen, Check, Copy, Link2 } from 'lucide-react';
import type { PluginUiText } from '@zhin.js/client';
import {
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
} from '@zhin.js/console-ui';
import {
  DEFAULT_WEBHOOK_PATH,
  buildWebhookUrl,
  defaultPreviewOrigin,
} from './workbench.js';

export interface OnboardingGuidePanelProps {
  readonly selectedWebhookPath?: string;
  readonly i18n: PluginUiText;
}

export function OnboardingGuidePanel({
  selectedWebhookPath,
  i18n,
}: OnboardingGuidePanelProps) {
  const { t } = i18n;
  const fieldId = useId();
  const [previewOrigin, setPreviewOrigin] = useState<string>(() => defaultPreviewOrigin());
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
      // Clipboard API unavailable in restricted contexts; CodeText remains selectable.
    }
  };

  return (
    <ContentStack gap="stack">
      <ContentStack gap="tight">
        <span className="text-md font-medium text-foreground">
          {t('LINE Developers 接入向导与 Webhook 预览')}
        </span>
        <span className="text-sm text-muted-foreground">
          {t('按步骤完成 LINE Messaging API Channel 凭证获取与 Webhook 回调配置')}
        </span>
      </ContentStack>

      <Grid min="22rem">
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2">
                <BookOpen className="size-4 text-primary" aria-hidden="true" />
                {t('LINE Developers Console 指引')}
              </CardTitle>
              <Badge variant="success">{t('Messaging API')}</Badge>
            </div>
            <CardDescription>
              {t('准备 Channel Secret、Access Token 并绑定 Webhook 地址')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ContentStack gap="stack">
              <div className="rounded-sub bg-sunken p-3 flex flex-col gap-1">
                <p className="text-body font-medium">
                  {t('步骤 1 · 创建 Messaging API Channel 并获取 Channel Secret')}
                </p>
                <p className="text-label text-muted-foreground">
                  {t('登录 LINE Developers Console，在 Provider 下新建或选择 Messaging API Channel，进入 Basic settings 页面复制 32 位 Channel secret。')}
                </p>
              </div>

              <div className="rounded-sub bg-sunken p-3 flex flex-col gap-1">
                <p className="text-body font-medium">
                  {t('步骤 2 · 签发长效 Channel Access Token')}
                </p>
                <p className="text-label text-muted-foreground">
                  {t('切换至 Messaging API 标签页，点击底部的 Issue 生成长效 Channel access token；建议关闭 Auto-reply messages 避免与机器人重复回复。')}
                </p>
              </div>

              <div className="rounded-sub bg-sunken p-3 flex flex-col gap-1">
                <p className="text-body font-medium">
                  {t('步骤 3 · 配置 HTTPS Webhook URL 并开启回调')}
                </p>
                <p className="text-label text-muted-foreground">
                  {t('将下方生成的完整 HTTPS Webhook URL 填回 LINE Developers Console 的 Webhook URL 栏位，保存并开启 Use webhook 开关（需由反向代理保留 x-line-signature 请求头）。')}
                </p>
              </div>
            </ContentStack>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Link2 className="size-4 text-primary" aria-hidden="true" />
              {t('Webhook 回调 URL 实时预览')}
            </CardTitle>
            <CardDescription>
              {t('LINE 仅向公网 HTTPS 地址投递签名事件，路径需与账号配置一致（默认 /line/webhook）')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ContentStack gap="stack">
              <Grid min="14rem">
                <FormField label={t('公网域名 (Origin)')} htmlFor={`${fieldId}-origin`}>
                  <Input
                    id={`${fieldId}-origin`}
                    value={previewOrigin}
                    placeholder="https://bot.example.com"
                    onChange={(e) => setPreviewOrigin(e.target.value)}
                  />
                </FormField>
                <FormField label={t('Webhook 路径 (Path)')} htmlFor={`${fieldId}-path`}>
                  <Input
                    id={`${fieldId}-path`}
                    value={previewPath}
                    placeholder={DEFAULT_WEBHOOK_PATH}
                    onChange={(e) => setPreviewPath(e.target.value)}
                  />
                </FormField>
              </Grid>

              <div className="rounded-sub p-3 bg-sunken flex flex-col gap-2">
                <p className="text-label text-muted-foreground">
                  {t('完整回调地址（填回 LINE Developers Console -> Webhook URL）')}
                </p>
                <div className="flex flex-wrap items-center justify-between gap-3">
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
              </div>
            </ContentStack>
          </CardContent>
        </Card>
      </Grid>
    </ContentStack>
  );
}
