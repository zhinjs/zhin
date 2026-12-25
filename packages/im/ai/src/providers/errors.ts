/** Safe protocol rejection without request payloads or provider response contents. */
export class ProviderProtocolError extends Error {
  readonly code: 'missing-call-context' | 'unsupported-parameter' | 'invalid-credential' | 'invalid-response';
  /** `refused`: the service answered with its own error code instead of doing the work. */
  constructor(code: ProviderProtocolError['code'], detail?: string, readonly refused = false) {
    super(detail ? `Provider protocol (${code}): ${detail}` : `Provider protocol: ${code}`);
    this.name = 'ProviderProtocolError';
    this.code = code;
  }
}
