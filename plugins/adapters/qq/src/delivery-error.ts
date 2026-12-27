import { EndpointDeliveryError } from '@zhin.js/im';

/** Project SDK request failures (including qq-official-bot ≥ 1.3.6 ApiError) into stable delivery evidence without exposing request data. */
export function qqDeliveryFailure(error: unknown) {
  const source = error instanceof EndpointDeliveryError && error.cause !== undefined ? error.cause : error;
  const value = source && typeof source === 'object'
    ? source as {
        status?: unknown;
        code?: unknown;
        url?: unknown;
        traceId?: unknown;
        retryable?: unknown;
        response?: { status?: unknown; data?: { code?: unknown; err_code?: unknown } };
        config?: { url?: unknown };
      }
    : {};
  const httpStatus = typeof value.status === 'number' && Number.isFinite(value.status)
    ? value.status
    : typeof value.response?.status === 'number' && Number.isFinite(value.response.status)
      ? value.response.status
      : undefined;
  let platformCode = typeof value.code === 'number' && Number.isFinite(value.code)
    ? value.code
    : typeof value.response?.data?.err_code === 'number' && Number.isFinite(value.response.data.err_code)
      ? value.response.data.err_code
      : typeof value.response?.data?.code === 'number' && Number.isFinite(value.response.data.code)
        ? value.response.data.code
        : undefined;
  let path = typeof value.url === 'string'
    ? value.url.split('?')[0]
    : typeof value.config?.url === 'string'
      ? value.config.url.split('?')[0]
      : '';
  const traceId = typeof value.traceId === 'string' && value.traceId ? value.traceId : undefined;
  const retryable = typeof value.retryable === 'boolean' ? value.retryable : undefined;
  // Legacy SDK 1.3.0-1.3.5 flattened Axios rejection into this exact message format.
  // Extract only operation suffix and numeric protocol code; never surface the message.
  const flattened = source instanceof Error ? /^Request "([^"]+)" failed with code\((\d+)\):/.exec(source.message) : null;
  if (flattened) {
    path ||= flattened[1].split('?')[0];
    platformCode ??= Number(flattened[2]);
  }
  const stage = /\/upload_prepare$/.test(path) ? 'upload_prepare' : /\/upload_part_finish$/.test(path) ? 'upload_part_finish' : /\/files$/.test(path) ? 'upload_complete' : /\/messages$/.test(path) ? 'send_message' : 'sdk_send';
  const isServerErrCode = platformCode !== undefined && platformCode >= 50000000 && platformCode <= 59999999;
  const knownRejection = retryable !== true
    && !isServerErrCode
    && (
      (httpStatus !== undefined && httpStatus >= 400 && httpStatus < 500)
      || (platformCode !== undefined && ((platformCode >= 400 && platformCode < 500) || platformCode >= 1000))
    );
  const failure = error instanceof EndpointDeliveryError ? error : new EndpointDeliveryError(knownRejection ? 'platform_rejected' : 'delivery_unconfirmed', knownRejection ? 'QQ platform rejected the outbound request' : 'QQ outbound request outcome is unknown', knownRejection ? 'rejected' : 'unknown', { cause: error });
  return {
    failure,
    diagnostic: {
      op: 'qq_delivery_failed',
      stage,
      httpStatus,
      platformCode,
      ...(traceId ? { traceId } : {}),
      ...(retryable !== undefined ? { retryable } : {}),
      code: failure.code,
      disposition: failure.disposition,
    },
  };
}
