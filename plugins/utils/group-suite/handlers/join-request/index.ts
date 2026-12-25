import { defineHandler } from 'zhin.js/handler';
import { outboundMessageToken, type Message } from '@zhin.js/core/runtime';
import { groupSuiteConfigFor } from '../../src/config.js';
import {
  buildJoinRequestPrompt,
  handleJoinRequestDecision,
  resolveEndpointManagement,
} from '../../src/join-request.js';
import { resolveGroupSuiteRuntime } from '../../src/runtime-state.js';

/**
 * Forward incoming canonical `request.group.add` events into the target group so group owners and
 * admins can approve/reject via native buttons or commands across all adapters.
 */
export default defineHandler({
  event: 'request.receive',
  async handle({ payload: request }) {
    if (request.name !== 'request.group.add'
      || request.conversation?.kind !== 'group'
      || !request.actor?.id) return;

    const config = groupSuiteConfigFor(this as Parameters<typeof groupSuiteConfigFor>[0], request);
    if (!config.joinRequestApproval) return;

    const runtime = resolveGroupSuiteRuntime(this);
    const record = runtime.joinRequests.add({
      requestId: request.id,
      endpointId: request.conversation.endpoint.id,
      adapter: request.conversation.endpoint.adapter,
      groupId: request.conversation.id,
      userId: request.actor.id,
      userName: request.actor.name || request.actor.id,
      ...(request.comment ? { comment: request.comment } : {}),
      createdAt: request.timestamp || Date.now(),
      ttlMs: config.joinRequestTtlMs,
    });

    const content = buildJoinRequestPrompt(
      record,
      this.locale,
      (message: Message, approve: boolean) => handleJoinRequestDecision(
        message,
        { approve, shortId: record.shortId, locale: message.locale ?? this.locale },
        {
          store: runtime.joinRequests,
          managementFor: (endpointId, signal) => resolveEndpointManagement(this, endpointId, signal),
          ttlMs: config.joinRequestTtlMs,
        },
      ),
    );

    const result = await this.use(outboundMessageToken).send({
      requester: this.owner.id,
      conversation: request.conversation,
      content,
    });
    if (result.status !== 'sent') {
      throw new Error(`Group join-request notice delivery ${result.status}`);
    }
  },
});
