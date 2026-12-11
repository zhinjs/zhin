import React, { useEffect, useId, useState } from 'react';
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
  Section,
  Segmented,
} from '@zhin.js/console-ui';
import {
  DEFAULT_WEBHOOK_PATH,
  buildWebhookUrl,
  defaultPreviewOrigin,
  type DingtalkAccountView,
} from './workbench.js';

export interface OnboardingGuidePanelProps {
  readonly accounts: readonly DingtalkAccountView[];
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
  const [guideMode, setGuideMode] = useState<'stream' | 'webhook'>(() =>
    accounts.some((acc) => acc.mode === 'webhook') ? 'webhook' : 'stream',
  );
  const [previewOrigin, setPreviewOrigin] = useState<string>(defaultPreviewOrigin);
  const [previewPath, setPreviewPath] = useState<string>(
    selectedWebhookPath || DEFAULT_WEBHOOK_PATH,
  );
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (selectedWebhookPath) {
      setPreviewPath(selectedWebhookPath);
    }
  }, [selectedWebhookPath]);

  const fullCallbackUrl = buildWebhookUrl(previewOrigin, previewPath);

  const handleCopy = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(fullCallbackUrl);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }
    } catch {
      // Clipboard API unavailable; CodeText remains selectable.
    }
  };

  return (
    <Section
      title={t('分步接入与回调预览')}
      description={t('按步骤完成钉钉开放平台配置，实时生成并复制 Webhook 回调地址')}
      actions={
        <Segmented
          aria-label={t('接入模式指引')}
          value={guideMode}
          onValueChange={(val) => setGuideMode(val === 'webhook' ? 'webhook' : 'stream')}
          options={[
            { value: 'stream', label: t('Stream 模式') },
            { value: 'webhook', label: t('Webhook 模式') },
          ]}
        />
      }
    >
      <Grid min="22rem">
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2">
                <Radio className="size-4 text-primary" aria-hidden="true" />
                {guideMode === 'stream' ? t('Stream 长连接（推荐，免公网）') : t('HTTP Webhook 回调')}
              </CardTitle>
              <Badge variant={guideMode === 'stream' ? 'success' : 'info'}>
                {guideMode === 'stream' ? 'Stream' : 'Webhook'}
              </Badge>
            </div>
            <CardDescription>{t('接入模式指引')}</CardDescription>
          </CardHeader>
          <CardContent>
            <ContentStack gap="stack">
              <div className="space-y-1 rounded-3 border p-3">
                <p className="text-body font-medium">{t('步骤 1 · 创建企业内部应用机器人')}</p>
                <p className="text-label text-muted-foreground">
                  {t('登录钉钉开放平台（open.dingtalk.com），进入「应用开发 → 企业内部开发 → 钉钉应用」，创建应用并开启「机器人」能力，记录凭证中的 Client ID (AppKey)、Client Secret (AppSecret) 与 RobotCode。')}
                </p>
              </div>

              <div className="space-y-1 rounded-3 border p-3">
                <p className="text-body font-medium">
                  {guideMode === 'stream'
                    ? t('步骤 2 · 开启 Stream 长连接模式')
                    : t('步骤 2 · 配置 HTTP Webhook 回调')}
                </p>
                <p className="text-label text-muted-foreground">
                  {guideMode === 'stream'
                    ? t('在「机器人配置 → 消息接收模式」选择「Stream 模式」并保存。Zhin 会主动与钉钉建立加密长连接，无需公网域名、FRP 或反向代理（如需互动卡片回调也可配置卡片模板 ID）。')
                    : t('在「机器人配置 → 消息接收模式」选择「HTTP 模式」，将下方生成的「Webhook 回调地址」填入「POST 请求地址」，确保公网 HTTPS 可转发到 Zhin HTTP 端口；Zhin 会自动校验钉钉请求签名。')}
                </p>
              </div>

              <div className="space-y-1 rounded-3 border p-3">
                <p className="text-body font-medium">{t('步骤 3 · 添加账号并验证对话')}</p>
                <p className="text-label text-muted-foreground">
                  {t('点击「添加钉钉机器人」填入凭证、连接模式与命令前缀，保存启动后即可点击账号卡上的「进入对话」直达会话测试。')}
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
              {t('完整回调地址（复制到钉钉开放平台 POST 地址）')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ContentStack gap="stack">
              {guideMode === 'stream' ? (
                <Alert>
                  <AlertDescription>
                    {t('当前处于 Stream 长连接指引：Stream 模式下无需填写公网 Webhook URL；若需切换至 HTTP 回调可随时复制此地址')}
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
                <FormField label={t('Webhook 回调路径')} htmlFor={`${fieldId}-path`}>
                  <Input
                    id={`${fieldId}-path`}
                    value={previewPath}
                    placeholder={DEFAULT_WEBHOOK_PATH}
                    onChange={(e) => setPreviewPath(e.target.value)}
                  />
                </FormField>
              </Grid>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-3 border p-3 bg-sunken">
                <CodeText className="min-w-0 flex-1 break-all">{fullCallbackUrl}</CodeText>
                <Button
                  type="button"
                  variant={copied ? 'secondary' : 'primary'}
                  size="sm"
                  onClick={() => void handleCopy()}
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
    </Section>
  );
}
