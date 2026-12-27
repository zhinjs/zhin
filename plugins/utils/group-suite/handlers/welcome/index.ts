import { jsx } from '@zhin.js/jsx';
import { segment } from 'zhin.js';
import { resolveLocale } from 'zhin.js/i18n';
import { defineHandler } from 'zhin.js/handler';
import { outboundMessageToken, type Message, type SendContent } from '@zhin.js/core/runtime';
import { CARD_WIDTH, cardThemeFor } from '../../src/card-layout.js';
import { buildCheckinHtml, embedAvatar } from '../../src/checkin-card.js';
import { checkIn } from '../../src/checkin-lib.js';
import { groupSuiteConfigFor } from '../../src/config.js';
import { messages as t } from '../../src/i18n.js';
import { groupSuiteRuntimeStore, resolveGroupSuiteRuntime } from '../../src/runtime-state.js';
import { buildWelcomeHtml, renderWelcomeTextForCard } from '../../src/welcome-card.js';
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
    let content: SendContent = { type: 'text', data: { text } };
    if (isJoin && config.welcomeCard) {
      const locale = resolveLocale((notice as { locale?: string }).locale);
      const renderedWelcomeText = renderWelcomeTextForCard(text, member);
      const memberAvatar = (member as { avatar?: string }).avatar;
      const html = await buildWelcomeHtml(
        {
          memberName: member.name || member.id,
          memberId: member.id,
          message: renderedWelcomeText,
        },
        await embedAvatar(memberAvatar),
        locale,
        config.cardSkin,
      );
      const handlerCtx = this as Parameters<typeof groupSuiteConfigFor>[0] & {
        readonly owner: Parameters<typeof resolveGroupSuiteRuntime>[0]['owner'];
      };
      content = [
        segment.html({
          html,
          text: renderedWelcomeText,
          width: CARD_WIDTH,
          backgroundColor: cardThemeFor(config.cardSkin).palette.canvas,
          fileName: 'welcome.png',
        }),
        jsx('button', {
          label: t(locale)('welcomeQuickCheckinBtn'),
          style: 'primary',
          onClick: async (clickMsg: Message): Promise<SendContent> => {
            const clickLocale = resolveLocale(clickMsg.locale ?? locale);
            const clickCfg = groupSuiteConfigFor(handlerCtx, clickMsg);
            const { text: checkinText, receipt } = await checkIn(
              { ...clickMsg, locale: clickLocale },
              clickCfg,
              resolveGroupSuiteRuntime({ owner: handlerCtx.owner, use: handlerCtx.use as Parameters<typeof resolveGroupSuiteRuntime>[0]['use'] }),
            );
            if (!receipt) return checkinText;
            const checkinHtml = await buildCheckinHtml(receipt, await embedAvatar(receipt.avatar), clickLocale, clickCfg.cardSkin);
            return segment.html({
              html: checkinHtml,
              text: checkinText,
              width: CARD_WIDTH,
              backgroundColor: cardThemeFor(clickCfg.cardSkin).palette.canvas,
              fileName: 'checkin.png',
            });
          },
        }),
      ];
    }

    const result = await this.use(outboundMessageToken).send({
      requester: this.owner.id,
      conversation: notice.conversation,
      content,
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
