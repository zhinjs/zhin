import { expectTypeOf } from 'vitest';
import type { Message, Notice, Request, SystemEvent } from 'zhin.js';
import type { Notice as CoreNotice, Request as CoreRequest, SystemEvent as CoreSystem, RuntimeSystemEvent, SystemEventBase } from '@zhin.js/core';
import type { Notice as RuntimeNotice, Request as RuntimeRequest, SystemEvent as RuntimeSystem } from '@zhin.js/core/runtime';
import type { Notice as FacadeNotice, Request as FacadeRequest, SystemEvent as FacadeSystem } from 'zhin.js/core/runtime';
import type { IncomingNotice, IncomingRequest, IncomingSystemEvent } from '@zhin.js/core';
import type { OneBotLikeNotice, OneBotLikeRequest, OneBotLikeSystemEvent } from '@zhin.js/adapter/onebot';
import { defineHandler } from 'zhin.js/handler';

// Included in tsconfig.typecheck.json so these assertions run in the CI type gate.
expectTypeOf<Notice>().toEqualTypeOf<CoreNotice>();
expectTypeOf<Notice>().toEqualTypeOf<RuntimeNotice>();
expectTypeOf<Notice>().toEqualTypeOf<FacadeNotice>();
expectTypeOf<Request>().toEqualTypeOf<CoreRequest>();
expectTypeOf<Request>().toEqualTypeOf<RuntimeRequest>();
expectTypeOf<Request>().toEqualTypeOf<FacadeRequest>();
// @zhin.js/adapter cannot import Core, so its OneBot payloads are checked against the canonical input here.
expectTypeOf<OneBotLikeNotice>().toMatchTypeOf<IncomingNotice>();
expectTypeOf<OneBotLikeRequest>().toMatchTypeOf<IncomingRequest>();
expectTypeOf<OneBotLikeSystemEvent>().toMatchTypeOf<IncomingSystemEvent>();
expectTypeOf<RuntimeSystemEvent>().toMatchTypeOf<SystemEventBase>();
expectTypeOf<SystemEvent>().toEqualTypeOf<CoreSystem>();
expectTypeOf<SystemEvent>().toEqualTypeOf<RuntimeSystem>();
expectTypeOf<SystemEvent>().toEqualTypeOf<FacadeSystem>();
expectTypeOf<Extract<keyof SystemEvent, 'conversation' | 'actor' | 'target' | '$approve'>>().toBeNever();
expectTypeOf<Extract<keyof Request, 'reaction' | 'durationSeconds'>>().toBeNever();
expectTypeOf<Extract<keyof Notice, '$id' | '$scene_id' | '$sub_type'>>().toBeNever();

defineHandler({
  event: 'notice.receive',
  handle({ payload }) {
    expectTypeOf(payload).toEqualTypeOf<Notice>();
    expectTypeOf(payload.conversation).toEqualTypeOf<Notice['conversation']>();
  },
});
defineHandler({
  event: 'request.receive',
  handle({ payload }) {
    expectTypeOf(payload).toEqualTypeOf<Request>();
    expectTypeOf(payload.actor.id).toBeString();
    expectTypeOf(payload.$approve).returns.toEqualTypeOf<Promise<void>>();
  },
});
defineHandler({
  event: 'system.receive',
  handle({ payload }) {
    expectTypeOf(payload).toEqualTypeOf<SystemEvent>();
    expectTypeOf(payload.type).toEqualTypeOf<'system'>();
  },
});

// Language and command references are part of the same public/runtime Message contract.
import { createTranslator, type Locale } from 'zhin.js/i18n';
import type { Message as CoreMessage } from '@zhin.js/core';
import type { Message as RuntimeMessage } from '@zhin.js/core/runtime';
import localeZhCN from '../src/locales/zh-CN.json' with { type: 'json' };
import localeEn from '../src/locales/en.json' with { type: 'json' };
expectTypeOf<Message>().toEqualTypeOf<CoreMessage>();
expectTypeOf<Message>().toEqualTypeOf<RuntimeMessage>();
expectTypeOf<Message['locale']>().toEqualTypeOf<Locale>();
expectTypeOf<Message['formatCommand']>().returns.toEqualTypeOf<string | undefined>();
const translate = createTranslator({ "zh-CN": localeZhCN.tests["public-events_test-d"], en: localeEn.tests["public-events_test-d"] });
translate('en')('greeting', { name: 'Ada' });
// @ts-expect-error Catalog keys are checked at the authoring boundary.
translate('en')('missing');
