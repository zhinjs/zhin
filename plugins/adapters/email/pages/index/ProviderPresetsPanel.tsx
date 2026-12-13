import React, { useState } from 'react';
import { AlertCircle, Mail, Plus, ShieldCheck } from 'lucide-react';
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
  ContentStack,
  Grid,
  InlineCode,
  KeyValueList,
} from '@zhin.js/console-ui';
import {
  EMAIL_PROVIDER_PRESETS,
  type EmailProviderPreset,
} from './workbench.js';

export interface ProviderPresetsPanelProps {
  readonly canAdd: boolean;
  readonly onApplyPreset: (preset: EmailProviderPreset) => void;
  readonly i18n: PluginUiText;
}

export function ProviderPresetsPanel({
  canAdd,
  onApplyPreset,
  i18n,
}: ProviderPresetsPanelProps) {
  const { locale, t } = i18n;
  const [selectedPresetId, setSelectedPresetId] = useState<EmailProviderPreset['id']>('qq');

  const activePreset =
    EMAIL_PROVIDER_PRESETS.find((item) => item.id === selectedPresetId) ?? EMAIL_PROVIDER_PRESETS[0]!;
  const presetLabel = locale === 'en' ? activePreset.labelEn : activePreset.label;
  const authNote = locale === 'en' ? activePreset.authNoteEn : activePreset.authNote;

  return (
    <ContentStack gap="stack">
      <ContentStack gap="tight">
        <span className="text-md font-medium text-foreground">
          {t('常见邮箱服务商快捷预设与授权码指引')}
        </span>
        <span className="text-sm text-muted-foreground">
          {t('选择邮箱服务商即可查看对应 SMTP/IMAP 参数与授权码开启步骤，支持一键带入创建表单')}
        </span>
      </ContentStack>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2">
              <Mail className="size-4 text-primary" aria-hidden="true" />
              {presetLabel}
            </CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              {EMAIL_PROVIDER_PRESETS.map((preset) => (
                <Button
                  key={preset.id}
                  type="button"
                  size="sm"
                  variant={preset.id === activePreset.id ? 'primary' : 'outline'}
                  onClick={() => setSelectedPresetId(preset.id)}
                  className="console-touch"
                >
                  {locale === 'en' ? preset.labelEn : preset.label}
                </Button>
              ))}
            </div>
          </div>
          <CardDescription>{t('授权码与安全认证提示')}</CardDescription>
        </CardHeader>
        <CardContent>
          <ContentStack gap="stack">
            <Grid min="16rem">
              <div className="rounded-sub bg-sunken p-3 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-body font-medium">{t('SMTP 发信配置')}</span>
                  <Badge variant={activePreset.smtpSecure ? 'success' : 'info'}>
                    {activePreset.smtpSecure ? 'SSL/TLS' : 'STARTTLS'}
                  </Badge>
                </div>
                <KeyValueList
                  columns={1}
                  items={[
                    { label: 'Host', value: <InlineCode>{activePreset.smtpHost}</InlineCode> },
                    { label: t('端口与协议'), value: `${activePreset.smtpPort} (${activePreset.smtpSecure ? 'secure=true' : 'secure=false'})` },
                  ]}
                />
              </div>

              <div className="rounded-sub bg-sunken p-3 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-body font-medium">{t('IMAP 收信配置')}</span>
                  <Badge variant={activePreset.imapTls ? 'success' : 'neutral'}>
                    {activePreset.imapTls ? 'TLS' : 'Plain'}
                  </Badge>
                </div>
                <KeyValueList
                  columns={1}
                  items={[
                    { label: 'Host', value: <InlineCode>{activePreset.imapHost}</InlineCode> },
                    { label: t('端口与协议'), value: `${activePreset.imapPort} (tls=${String(activePreset.imapTls)})` },
                  ]}
                />
              </div>
            </Grid>

            <Alert>
              <AlertCircle className="size-4" aria-hidden="true" />
              <AlertDescription className="flex items-start gap-2">
                <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
                <span>{authNote}</span>
              </AlertDescription>
            </Alert>

            {canAdd ? (
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="soft"
                  size="sm"
                  onClick={() => onApplyPreset(activePreset)}
                  className="console-touch"
                >
                  <Plus className="size-4" aria-hidden="true" />
                  {t('使用此预设添加邮箱')}
                </Button>
              </div>
            ) : null}
          </ContentStack>
        </CardContent>
      </Card>
    </ContentStack>
  );
}
