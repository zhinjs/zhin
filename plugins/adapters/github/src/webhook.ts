/**
 * GitHub webhook HTTP: verify → parse → admit inbound comments.
 */
import type { HttpHost, HttpRouteRegistration } from '@zhin.js/host-http';
import { readTextBody } from '@zhin.js/host-http-contract';
import { formatCompact, getLogger } from '@zhin.js/logger';
import {
  headerValue,
  parseIssueCommentInbound,
  parsePrReviewCommentInbound,
  parsePrReviewInbound,
  verifyWebhookSignature,
  type GithubInboundComment,
  type IssueCommentPayload,
  type PRReviewCommentPayload,
  type PRReviewPayload,
  type ResolvedGithubConfig,
} from './protocol.js';

const logger = getLogger('github');

export type GithubWebhookOutcome =
  | 'admitted_inbound'
  | 'platform_event'
  | 'invalid_signature'
  | 'bad_request'
  | 'unconfigured'
  | 'dispatch_failed';

export interface GithubWebhookEventRecord {
  id: string;
  timestamp: number;
  event: string;
  action?: string;
  repo?: string;
  sender?: string;
  deliveryId?: string;
  statusCode: number;
  outcome: GithubWebhookOutcome;
  detail?: string;
}

export interface GithubWebhookHandler {
  readonly config: ResolvedGithubConfig;
  admitPlatform(name: string, event: unknown): void;
  admit(comment: GithubInboundComment, nativeEvent?: unknown): boolean | void;
  recordWebhookEvent?(record: GithubWebhookEventRecord): void;
}

function makeWebhookRecordId(deliveryId?: string): string {
  if (deliveryId) return deliveryId;
  return `wh_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function registerGithubWebhookRoutes(
  http: HttpHost,
  handler: GithubWebhookHandler,
): HttpRouteRegistration[] {
  const routePath = handler.config.webhookPath;
  return [
    http.route('POST', routePath, (request) => handleGithubWebhookRequest(request, handler), { summary: 'GitHub webhook', tags: ['github'] }),
  ];
}

export async function handleGithubWebhookRequest(
  request: Request,
  handler: GithubWebhookHandler,
): Promise<Response> {
  const secret = handler.config.webhookSecret;
  const signature = headerValue(request.headers, 'x-hub-signature-256');
  const event = headerValue(request.headers, 'x-github-event');
  const deliveryId = headerValue(request.headers, 'x-github-delivery');

  if (!secret) {
    handler.recordWebhookEvent?.({
      id: makeWebhookRecordId(deliveryId),
      timestamp: Date.now(),
      event: event || 'unknown',
      deliveryId,
      statusCode: 503,
      outcome: 'unconfigured',
      detail: 'Webhook not configured',
    });
    return new Response(JSON.stringify({ error: 'Webhook not configured' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
  }

  if (!signature || !event) {
    handler.recordWebhookEvent?.({
      id: makeWebhookRecordId(deliveryId),
      timestamp: Date.now(),
      event: event || 'unknown',
      deliveryId,
      statusCode: 400,
      outcome: 'bad_request',
      detail: 'Missing signature or event header',
    });
    return new Response(JSON.stringify({ error: 'Missing signature or event header' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }

  try {
    const rawBody = await readTextBody(request);
    if (!verifyWebhookSignature(secret, rawBody, signature)) {
      logger.warn(formatCompact({
        op: 'webhook',
        ok: false,
        error: 'invalid signature',
        delivery: deliveryId,
      }));
      handler.recordWebhookEvent?.({
        id: makeWebhookRecordId(deliveryId),
        timestamp: Date.now(),
        event,
        deliveryId,
        statusCode: 401,
        outcome: 'invalid_signature',
        detail: 'Invalid signature',
      });
      return new Response(JSON.stringify({ error: 'Invalid signature' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
    }

    let payload: unknown;
    try {
      payload = rawBody ? JSON.parse(rawBody) : {};
    } catch {
      handler.recordWebhookEvent?.({
        id: makeWebhookRecordId(deliveryId),
        timestamp: Date.now(),
        event,
        deliveryId,
        statusCode: 400,
        outcome: 'bad_request',
        detail: 'Invalid JSON',
      });
      return new Response(JSON.stringify({ error: 'Invalid JSON' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    }

    void dispatchGithubWebhookPayload(event, payload, handler, deliveryId).catch((e) => {
      logger.error(`Webhook 事件处理失败 (${event}):`, e);
      handler.recordWebhookEvent?.({
        id: makeWebhookRecordId(deliveryId),
        timestamp: Date.now(),
        event,
        deliveryId,
        statusCode: 200,
        outcome: 'dispatch_failed',
        detail: e instanceof Error ? e.message : String(e),
      });
    });
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } catch (error) {
    logger.error('Webhook error:', error);
    handler.recordWebhookEvent?.({
      id: makeWebhookRecordId(deliveryId),
      timestamp: Date.now(),
      event,
      deliveryId,
      statusCode: 500,
      outcome: 'dispatch_failed',
      detail: error instanceof Error ? error.message : String(error),
    });
    return new Response(JSON.stringify({ error: 'Internal Server Error' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }
}

export async function dispatchGithubWebhookPayload(
  event: string,
  payload: unknown,
  handler: GithubWebhookHandler,
  deliveryId?: string,
): Promise<void> {
  if (!payload || typeof payload !== 'object') return;
  const body = payload as Record<string, unknown>;
  const action = typeof body.action === 'string' && body.action ? body.action : undefined;
  const repo = (body.repository as { full_name?: string } | undefined)?.full_name;
  const sender = (body.sender as { login?: string } | undefined)?.login;
  logger.debug(`Webhook: ${event}${action ? `.${action}` : ''} ${repo || ''}`);
  handler.admitPlatform(
    action ? `${event}.${action}` : event,
    payload,
  );

  let admittedInbound = false;
  if (event === 'issue_comment') {
    const inbound = parseIssueCommentInbound(payload as IssueCommentPayload);
    if (inbound) {
      admittedInbound = handler.admit(inbound, payload) === true;
    }
  } else if (event === 'pull_request_review_comment') {
    const inbound = parsePrReviewCommentInbound(payload as PRReviewCommentPayload);
    if (inbound) {
      admittedInbound = handler.admit(inbound, payload) === true;
    }
  } else if (event === 'pull_request_review') {
    const inbound = parsePrReviewInbound(payload as PRReviewPayload);
    if (inbound) {
      admittedInbound = handler.admit(inbound, payload) === true;
    }
  }

  handler.recordWebhookEvent?.({
    id: makeWebhookRecordId(deliveryId),
    timestamp: Date.now(),
    event,
    ...(action ? { action } : {}),
    ...(repo ? { repo } : {}),
    ...(sender ? { sender } : {}),
    ...(deliveryId ? { deliveryId } : {}),
    statusCode: 200,
    outcome: admittedInbound ? 'admitted_inbound' : 'platform_event',
  });
  // Cross-adapter subscription fan-out deferred (needs multi-adapter send in Runtime).
}
