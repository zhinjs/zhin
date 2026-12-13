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
  Segmented,
} from '@zhin.js/console-ui';
import {
  DEFAULT_WEBHOOK_PATH,
  buildWebhookUrl,
  defaultPreviewOrigin,
  type TelegramAccountView,
  type TelegramMode,
} from './workbench.js';

export interface OnboardingGuidePanelProps {
  readonly accounts: readonly TelegramAccountView[];
  readonly selectedWebhookDomain?: string;
  readonly selectedWebhookPath?: string;
  readonly i18n: PluginUiText;
}

export function OnboardingGuidePanel({
  accounts,
  selectedWebhookDomain,
  selectedWebhookPath,
  i18n,
}: OnboardingGuidePanelProps) {
  const { t } = i18n;
  const fieldId = useId();
  const [guideMode, setGuideMode] = useState<TelegramMode>(() =>
    accounts.some((acc) => acc.mode === 'webhook') ? 'webhook' : 'polling',
  );
  const [previewOrigin, setPreviewOrigin] = useState<string>(
    () => selectedWebhookDomain || defaultPreviewOrigin(),
  );
  const [previewPath, setPreviewPath] = useState<string>(
    () => selectedWebhookPath || DEFAULT_WEBHOOK_PATH,
  );
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (selectedWebhookDomain) {
      setPreviewOrigin(selectedWebhookDomain);
    }
  }, [selectedWebhookDomain]);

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
    <ContentStack gap="stack">
      <Card>
        <CardHeader>
          <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
            <ContentStack gap="tight">
              <CardTitle className="flex items-center gap-2">
                <Radio className="size-4 text-primary" aria-hidden="true" />
                {guideMode === 'polling'
                  ? t('Long Polling（免公网推荐）')
                  : t('Webhook 公网回调')}
              </CardTitle>
              <CardDescription>{t('按步骤完成 @BotFather 创建与接入配置，实时生成并复制 Webhook 回调地址')}</CardDescription>
            </ContentStack>
            <Segmented
              aria-label={t('接入模式指引')}
              value={guideMode}
              onValueChange={(val) => setGuideMode(val === 'webhook' ? 'webhook' : 'polling')}
              options={[
                { value: 'polling', label: t('Polling 模式') },
                { value: 'webhook', label: t('Webhook 模式') },
              ]}
            />
          </ContentStack>
        </CardHeader>
        <CardContent>
          <ContentStack gap="stack">
            <Grid min="16rem">
              <div className="flex flex-col gap-2 rounded-sub bg-sunken p-4">
                <span className="text-md font-medium text-foreground">{t('步骤 1 · 通过 @BotFather 创建机器人')}</span>
                <span className="text-label text-muted-foreground">
                  {t('在 Telegram 搜索 @BotFather 并发送 /newbot，按指引设置机器人名称与以 bot 结尾的用户名，复制形如 123456789:AAH... 的 Bot Token。可通过 /mybots 查看或 /revoke 重置令牌。')}
                </span>
              </div>

              <div className="flex flex-col gap-2 rounded-sub bg-sunken p-4">
                <span className="text-md font-medium text-foreground">
                  {guideMode === 'polling'
                    ? t('步骤 2 · 开启 Long Polling 长轮询')
                    : t('步骤 2 · 配置 HTTPS Webhook 回调')}
                </span>
                <span className="text-label text-muted-foreground">
                  {guideMode === 'polling'
                    ? t('保持「长轮询模式 (Polling)」开启，Zhin 会主动调用 getUpdates 拉取更新，无需公网域名、HTTPS 证书或反向代理。注意同一 Bot Token 不要同时在多个进程轮询。')
                    : t('关闭长轮询并在编辑表单填写公网 HTTPS 域名（webhook.domain）与回调路径（webhook.path）。Zhin 启动时会自动注册路由并调用 setWebhook；强烈建议设置签名密钥校验 X-Telegram-Bot-Api-Secret-Token 请求头。')}
                </span>
              </div>

              <div className="flex flex-col gap-2 rounded-sub bg-sunken p-4">
                <span className="text-md font-medium text-foreground">{t('步骤 3 · 群聊隐私模式与 API 反代')}</span>
                <span className="text-label text-muted-foreground">
                  {t('Telegram Bot 默认开启群聊隐私模式（仅接收 /命令、@机器人 和回复消息）。如需接收群内普通消息，请在 @BotFather 发送 /setprivacy 选择 Disable（或将机器人设为群管理员）。网络受限时可在高级配置填写自定义 Bot API 反代地址（apiBaseUrl）。')}
                </span>
              </div>
            </Grid>
          </ContentStack>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <ContentStack direction="row" gap="tight" align="center" justify="between" wrap>
            <ContentStack gap="tight">
              <CardTitle className="flex items-center gap-2">
                <Link2 className="size-4 text-primary" aria-hidden="true" />
                {t('Webhook 回调 URL 实时预览')}
              </CardTitle>
              <CardDescription>
                {t('完整回调地址（Zhin 启动时自动注册 setWebhook）')}
              </CardDescription>
            </ContentStack>
            <Badge variant={guideMode === 'polling' ? 'success' : 'info'}>
              {guideMode === 'polling' ? 'Long Polling' : 'Webhook'}
            </Badge>
          </ContentStack>
        </CardHeader>
        <CardContent>
          <ContentStack gap="stack">
            {guideMode === 'polling' ? (
              <Alert>
                <AlertDescription>
                  {t('当前处于 Long Polling 指引：长轮询模式无需公网 Webhook URL；若需切换至 Webhook 模式可随时复制此地址')}
                </AlertDescription>
              </Alert>
            ) : null}

            <Grid min="14rem">
              <FormField label={t('Webhook 公网域名 (Origin)')} htmlFor={`${fieldId}-origin`}>
                <Input
                  id={`${fieldId}-origin`}
                  value={previewOrigin}
                  placeholder="https://bot.example.com"
                  onChange={(e) => setPreviewOrigin(e.target.value)}
                />
              </FormField>
              <FormField label={t('Webhook 本地路由 (Path)')} htmlFor={`${fieldId}-path`}>
                <Input
                  id={`${fieldId}-path`}
                  value={previewPath}
                  placeholder={DEFAULT_WEBHOOK_PATH}
                  onChange={(e) => setPreviewPath(e.target.value)}
                />
              </FormField>
            </Grid>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-sub border p-3 bg-sunken">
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
    </ContentStack>
  );
}
