import { defineHandler } from 'zhin.js/handler';
import { outboundMessageToken } from '@zhin.js/core/runtime';
import { groupSuiteConfigFor } from '../../src/config.js';
import { groupSuiteRuntimeStore } from '../../src/runtime-state.js';
import { groupSuiteSendsWelcome } from '../../src/welcome-scope.js';
import { hintLegacyPlaceholders } from '../../src/welcome-template.js';

/** Canonical notice input only; no SDK-specific callbacks or direct platform sends. */
export default defineHandler({
  event: 'notice.receive',
  async handle({ payload: notice }) {
    if (notice.conversation?.kind !== 'group' || !notice.target?.id) return;
    const isJoin = notice.name === 'notice.group.member_increase';
    const isLeave = notice.name === 'notice.group.member_decrease';
    if (!isJoin && !isLeave) return;

    const config = groupSuiteConfigFor(this as Parameters<typeof groupSuiteConfigFor>[0], notice);
    const text = isJoin ? config.welcomeMessage : config.leaveMessage;
    if (!text) return;

    // #1012 A9 option 2: once the Agent session welcome (session-ops `welcome.enabled`) owns this
    // conversation, MemberLifecycle sends the single welcome with its own gates; this plugin stays silent.
    if (isJoin && !groupSuiteSendsWelcome(this, config.welcomeConversations, notice.conversation)) return;
    if (isLeave && config.welcomeConversations !== undefined
      && !groupSuiteSendsWelcome(this, config.welcomeConversations, notice.conversation)) return;

    const cooldownMs = typeof config.memberNoticeCooldownMs === 'number' && config.memberNoticeCooldownMs > 0
      ? config.memberNoticeCooldownMs
      : 0;
    const runtime = this.has?.(groupSuiteRuntimeStore) ? this.use(groupSuiteRuntimeStore) : undefined;
    const throttleKey = `${notice.conversation.endpoint.id}\0${notice.conversation.id}\0${notice.name}`;
    const now = Date.now();
    if (cooldownMs > 0 && runtime) {
      const last = runtime.memberNoticeLastSent.get(throttleKey);
      if (last !== undefined && now - last < cooldownMs) return;
    }

    // Old `{name}` / `${menu}` placeholders are sent as written; tell the operator once (#1250).
    hintLegacyPlaceholders(isJoin ? 'welcomeMessage' : 'leaveMessage', notice.conversation.endpoint.id, text);
    // #1250: the text is an outbound template; the subject member is passed as `sender` data,
    // so the renderer fills `${sender.name}` / `${bot.menu}` / `${command.*}` safely.
    const member = notice.target;
    const result = await this.use(outboundMessageToken).send({
      requester: this.owner.id,
      conversation: notice.conversation,
      content: { type: 'text', data: { text } },
      incoming: {
        sender: { id: member.id, name: member.name || member.id },
        content: '',
        timestamp: notice.timestamp,
      },
    });
    if (result.status !== 'sent') {
      // Unknown delivery must remain visible, and must never trigger an automatic duplicate send.
      throw new Error(`Group ${isJoin ? 'welcome' : 'leave'} delivery ${result.status}`);
    }
    if (cooldownMs > 0 && runtime) {
      runtime.memberNoticeLastSent.set(throttleKey, now);
    }
  },
});
