import React, { useEffect, useId, useMemo, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import type { AdapterConsoleFieldView, PluginUiText } from '@zhin.js/client';
import {
  Alert,
  AlertDescription,
  Button,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Disclosure,
  FormField,
  Grid,
  InlineCode,
  Input,
  KeyValueList,
  SelectField,
  StatusDot,
  Switch,
} from '@zhin.js/console-ui';
import {
  errorText,
  fieldText,
  type ConnectionTestResult,
  type IpadWechatAccountView,
  type IpadWechatRuntimeStatus,
} from './workbench.js';

export type AccountEditorMode =
  | { readonly open: false }
  | { readonly open: true; readonly kind: 'add' }
  | { readonly open: true; readonly kind: 'edit'; readonly account: IpadWechatAccountView };

export interface AccountEditorSubmitPayload {
  readonly kind: 'add' | 'update' | 'replace';
  readonly instanceId?: string;
  readonly id: string;
  readonly values: Record<string, string>;
  readonly autoStart?: boolean;
}

export interface AccountEditorDialogProps {
  readonly mode: AccountEditorMode;
  readonly status: IpadWechatRuntimeStatus;
  readonly onClose: () => void;
  readonly onSubmit: (payload: AccountEditorSubmitPayload) => Promise<void>;
  readonly i18n: PluginUiText;
}

const BASIC_KEYS = new Set(['dataDir', 'commandPrefix']);
const PROTOCOL_KEYS = [
  'loginTimeoutMs',
  'qrPollIntervalMs',
  'heartbeatIntervalSeconds',
  'reconnect',
  'ignoreSelfMessages',
  'downloadImages',
];
const VERIFICATION_KEYS = [
  'verification.publicOrigin',
  'verification.host',
  'verification.port',
  'verification.key',
  'verification.cert',
  'verification.timeoutMs',
];

const UNSET_SELECT_VALUE = '__unset__';

export function AccountEditorDialog({
  mode,
  status,
  onClose,
  onSubmit,
  i18n,
}: AccountEditorDialogProps) {
  const { locale, t } = i18n;
  const baseId = useId();
  const [accountId, setAccountId] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [initialValues, setInitialValues] = useState<Record<string, string>>({});
  const [touchedCommandPrefix, setTouchedCommandPrefix] = useState(false);
  const [autoStart, setAutoStart] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const fieldMap = useMemo(() => {
    const map = new Map<string, AdapterConsoleFieldView>();
    for (const f of status.fields ?? []) {
      map.set(f.key, f);
    }
    return map;
  }, [status.fields]);

  useEffect(() => {
    if (!mode.open) {
      setFormError(null);
      setSubmitting(false);
      return;
    }
    setFormError(null);
    setSubmitting(false);
    setTouchedCommandPrefix(false);
    if (mode.kind === 'add') {
      setAccountId('');
      setValues({});
      setInitialValues({});
      setAutoStart(true);
    } else {
      const prefill: Record<string, string> = {};
      const src = mode.account.configuredValues ?? {};
      for (const field of status.fields ?? []) {
        if (field.secret || field.env) continue;
        if (Object.hasOwn(src, field.key)) {
          prefill[field.key] = src[field.key] ?? '';
        }
      }
      setAccountId(mode.account.id);
      setValues(prefill);
      setInitialValues(prefill);
      setAutoStart(false);
    }
  }, [mode, status.fields]);

  const isEdit = mode.open && mode.kind === 'edit';
  const originalId = isEdit ? mode.account.id : '';
  const trimmedId = accountId.trim();
  const isReplace = isEdit && trimmedId !== '' && trimmedId !== originalId;

  const setFieldValue = (key: string, next: string) => {
    if (key === 'commandPrefix') setTouchedCommandPrefix(true);
    setValues((prev) => ({ ...prev, [key]: next }));
  };

  const renderField = (key: string) => {
    const field = fieldMap.get(key);
    const controlId = `${baseId}-${key}`;
    const label = field ? fieldText(field, locale, 'label') : key;
    const hint =
      key === 'commandPrefix'
        ? t('可选：配置命令前缀（如 #、/），留空继承全局默认；编辑时清空可设为无前缀')
        : key === 'dataDir'
          ? t('默认 data/ipad-wechat；每个账号隔离在 <dataDir>/accounts/<instance>')
          : field
            ? fieldText(field, locale, 'description')
            : '';
    const placeholder = field ? fieldText(field, locale, 'placeholder') : '';
    const val = values[key] ?? '';

    if (field?.type === 'boolean') {
      const selectVal = val === 'true' || val === 'false' ? val : UNSET_SELECT_VALUE;
      return (
        <FormField key={key} label={label} hint={hint} htmlFor={controlId}>
          <SelectField
            id={controlId}
            value={selectVal}
            onValueChange={(next) =>
              setFieldValue(key, next === UNSET_SELECT_VALUE ? '' : next)
            }
            options={[
              { value: UNSET_SELECT_VALUE, label: locale === 'en' ? 'Default' : '使用默认值' },
              { value: 'true', label: locale === 'en' ? 'Enabled (true)' : '开启 (true)' },
              { value: 'false', label: locale === 'en' ? 'Disabled (false)' : '关闭 (false)' },
            ]}
          />
        </FormField>
      );
    }

    return (
      <FormField
        key={key}
        label={label}
        hint={hint}
        required={field?.required}
        htmlFor={controlId}
      >
        <Input
          id={controlId}
          type={field?.type === 'number' ? 'number' : 'text'}
          value={val}
          placeholder={placeholder}
          onChange={(e) => setFieldValue(key, e.target.value)}
        />
      </FormField>
    );
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mode.open || submitting) return;
    setFormError(null);

    if (!trimmedId) {
      setFormError(t('账号 ID 不能为空'));
      return;
    }
    if (status.idPattern) {
      const re = new RegExp(status.idPattern, 'u');
      if (!re.test(trimmedId)) {
        setFormError(
          (locale === 'en' ? status.idHintI18n?.en : undefined) ||
            status.idHint ||
            t('账号 ID 仅支持字母、数字、点(.)、下划线(_)或连字符(-)'),
        );
        return;
      }
    }

    const submitValues: Record<string, string> = {};
    const targetKind: AccountEditorSubmitPayload['kind'] = !isEdit
      ? 'add'
      : isReplace
        ? 'replace'
        : 'update';

    const declaredKeys = new Set((status.fields ?? []).map((f) => f.key));
    for (const [key, rawVal] of Object.entries(values)) {
      if (!declaredKeys.has(key) && !BASIC_KEYS.has(key)) continue;
      const field = fieldMap.get(key);
      const isPrefix = key === 'commandPrefix';
      const cleaned = isPrefix ? (rawVal.trim() === '' ? '' : rawVal) : rawVal.trim();

      if (field?.type === 'number') {
        if (!cleaned) continue;
        const parsedNum = Number(cleaned);
        if (!Number.isFinite(parsedNum)) {
          setFormError(`${fieldText(field, locale, 'label')}: ${t('数字字段须填写有效数值')}`);
          return;
        }
        submitValues[key] = cleaned;
        continue;
      }

      if (field?.type === 'boolean') {
        if (cleaned === 'true' || cleaned === 'false') {
          submitValues[key] = cleaned;
        }
        continue;
      }

      if (isPrefix) {
        const hadInitial = Object.hasOwn(initialValues, 'commandPrefix');
        if (cleaned !== '' || touchedCommandPrefix || hadInitial) {
          submitValues.commandPrefix = cleaned;
        }
        continue;
      }

      if (!cleaned) {
        if (
          targetKind === 'update' &&
          Object.hasOwn(initialValues, key) &&
          initialValues[key] !== '' &&
          !key.startsWith('verification.')
        ) {
          submitValues[key] = '';
        }
        continue;
      }

      submitValues[key] = cleaned;
    }

    setSubmitting(true);
    try {
      await onSubmit({
        kind: targetKind,
        ...(isEdit && mode.account.instanceId ? { instanceId: mode.account.instanceId } : {}),
        id: trimmedId,
        values: submitValues,
        ...(targetKind === 'add' ? { autoStart } : {}),
      });
      onClose();
    } catch (error) {
      setFormError(errorText(error, i18n));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={mode.open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <DialogContent className="overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {isEdit ? t('编辑微信 iPad 账号') : t('新增微信 iPad 账号')}
          </DialogTitle>
          <DialogDescription>
            {t('协议服务 / SDK 目录')} &amp; {t('命令前缀')}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleFormSubmit(e)} className="space-y-4">
          {formError ? (
            <Alert variant="destructive">
              <AlertCircle className="size-4" aria-hidden="true" />
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          ) : null}

          {isReplace ? (
            <Alert variant="warning">
              <AlertCircle className="size-4" aria-hidden="true" />
              <AlertDescription>
                {t('检测到修改了账号 ID：保存将执行「替换账号」（不会继承原微信号会话与登录态）')}
              </AlertDescription>
            </Alert>
          ) : null}

          <Grid min="16rem">
            <FormField
              label={t('账号 ID')}
              hint={
                (locale === 'en' ? status.idHintI18n?.en : undefined) ||
                status.idHint ||
                t('账号 ID 仅支持字母、数字、点(.)、下划线(_)或连字符(-)')
              }
              required
              htmlFor={`${baseId}-id`}
            >
              <Input
                id={`${baseId}-id`}
                value={accountId}
                placeholder="wechat-main"
                disabled={isEdit && !status.runtime?.canReplace}
                onChange={(e) => setAccountId(e.target.value)}
              />
            </FormField>
            {renderField('dataDir')}
          </Grid>

          {renderField('commandPrefix')}

          {!isEdit ? (
            <div className="flex items-center justify-between gap-4 rounded-3 border p-3">
              <label htmlFor={`${baseId}-autostart`} className="text-body font-medium cursor-pointer">
                {t('保存后立即启动并生成二维码')}
              </label>
              <Switch
                id={`${baseId}-autostart`}
                checked={autoStart}
                onCheckedChange={setAutoStart}
              />
            </div>
          ) : null}

          <Disclosure summary={t('高阶协议与设备验证配置')}>
            <div className="space-y-4 pt-2">
              <Grid min="14rem">
                {PROTOCOL_KEYS.filter((k) => fieldMap.has(k)).map(renderField)}
              </Grid>
              <Grid min="14rem">
                {VERIFICATION_KEYS.filter((k) => fieldMap.has(k)).map(renderField)}
              </Grid>
            </div>
          </Disclosure>

          <DialogFooter>
            <Button type="button" variant="secondary" disabled={submitting} onClick={onClose}>
              {t('取消')}
            </Button>
            <Button type="submit" variant="primary" disabled={submitting}>
              {isReplace
                ? t('确认替换并保存')
                : isEdit
                  ? t('保存更改')
                  : autoStart
                    ? t('保存并启动')
                    : t('创建账号')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface DeleteAccountDialogProps {
  readonly target: IpadWechatAccountView | null;
  readonly onClose: () => void;
  readonly onConfirm: (account: IpadWechatAccountView) => Promise<void>;
  readonly i18n: PluginUiText;
}

export function DeleteAccountDialog({
  target,
  onClose,
  onConfirm,
  i18n,
}: DeleteAccountDialogProps) {
  const { t } = i18n;
  return (
    <ConfirmDialog
      open={target !== null}
      onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}
      variant="destructive"
      title={t('确认删除账号')}
      description={target ? t('确定删除账号「{0}」？已保存的登录目录不会自动删磁盘，但实例会从运行时移除。', target.id) : ''}
      confirmLabel={t('删除')}
      cancelLabel={t('取消')}
      onConfirm={async () => {
        if (target) await onConfirm(target);
      }}
    />
  );
}

export interface MigrationDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onConfirm: () => Promise<void>;
  readonly i18n: PluginUiText;
}

export function MigrationConfirmDialog({
  open,
  onClose,
  onConfirm,
  i18n,
}: MigrationDialogProps) {
  const { t } = i18n;
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}
      title={t('确认迁移旧配置账号')}
      description={t('首次在 Console 写操作需要把 zhin.config.yml 中的历史账号迁移到持久化账号目录；原身份与会话历史会保留。')}
      confirmLabel={t('确认迁移并继续')}
      cancelLabel={t('取消')}
      onConfirm={onConfirm}
    />
  );
}

export interface ConnectionTestDialogProps {
  readonly state: { readonly accountId: string; readonly result: ConnectionTestResult } | null;
  readonly onClose: () => void;
  readonly i18n: PluginUiText;
}

export function ConnectionTestDialog({
  state,
  onClose,
  i18n,
}: ConnectionTestDialogProps) {
  const { locale, t } = i18n;
  const result = state?.result;
  return (
    <Dialog open={state !== null} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {t('连接测试结果')}
            {state ? <InlineCode>{state.accountId}</InlineCode> : null}
          </DialogTitle>
        </DialogHeader>
        {result ? (
          <div className="space-y-4">
            <StatusDot tone={result.reachable || result.connected ? 'ok' : 'danger'}>
              {result.connected
                ? (locale === 'en' ? 'Connected' : '已连接在线')
                : result.reachable
                  ? (locale === 'en' ? 'Reachable' : '端口可达')
                  : (locale === 'en' ? 'Failed' : '测试失败')}
            </StatusDot>
            <KeyValueList
              columns={1}
              items={[
                { label: locale === 'en' ? 'Message' : '结果说明', value: result.message || result.status || '—' },
                ...(result.phase
                  ? [{ label: locale === 'en' ? 'Phase' : '运行阶段', value: result.phase }]
                  : []),
                ...(result.transportState
                  ? [{ label: locale === 'en' ? 'Transport' : '链路状态', value: result.transportState }]
                  : []),
                ...(result.latencyMs !== undefined
                  ? [{ label: locale === 'en' ? 'Latency' : '耗时', value: `${result.latencyMs} ms` }]
                  : []),
              ]}
            />
          </div>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="primary" onClick={onClose}>
            {t('关闭')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
