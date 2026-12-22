import { EndpointDeliveryError } from '@zhin.js/im-contract';

/** DNS and connect-phase codes: no connection exists yet, so no request byte was written. */
const BEFORE_CONNECT = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT']);

function neverConnected(error: unknown, depth: number): boolean {
  if (!error || typeof error !== 'object' || depth > 4) return false;
  const { code, syscall, errors, cause, original } = error as {
    code?: unknown; syscall?: unknown; errors?: unknown; cause?: unknown; original?: unknown;
  };
  if (typeof code === 'string' && BEFORE_CONNECT.has(code)) return true;
  // ETIMEDOUT, EHOSTUNREACH, … are also raised by reads and writes of an open connection.
  if (syscall === 'connect' || syscall === 'getaddrinfo') return true;
  // Node tries every address of a host and reports the failures together.
  if (Array.isArray(errors) && errors.length) return errors.every(item => neverConnected(item, depth + 1));
  // fetch and axios keep the socket error in `cause`, the Slack SDK in `original`.
  return neverConnected(cause, depth + 1) || neverConnected(original, depth + 1);
}

/**
 * The confirmed-not-sent error for a request whose connection was never opened (DNS failure, refused
 * or unreachable host); `undefined` when the request may have left this host. Only valid for a client
 * that makes one attempt: after an SDK's own retry the last failure says nothing about the first try.
 */
export function endpointUnreachableError(error: unknown): EndpointDeliveryError | undefined {
  return neverConnected(error, 0)
    ? new EndpointDeliveryError('endpoint_disconnected', 'Platform API could not be reached', 'not_sent', { cause: error })
    : undefined;
}
