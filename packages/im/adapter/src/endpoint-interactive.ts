import type { ConversationRef } from '@zhin.js/im-contract';

/**
 * What this account can currently do with native buttons in one conversation, when that is less than
 * the Adapter's static `segments.interactive: 'native'` declaration (a missing card template, a
 * template with a fixed number of buttons). Core degrades what is left out to numbered text.
 * Like `resolveCapabilities` (ADR 0044) it can only narrow, never widen, the static declaration.
 */
export interface EndpointInteractiveLimits {
  /** `false`: no native buttons here; every keyboard goes out as text. */
  readonly native?: false;
  /** Most buttons one message may carry; the static limit still applies on top. */
  readonly maxButtons?: number;
  /** `false`: the platform control has no disabled state; disabled buttons are written as text. */
  readonly disabledButtons?: false;
  /**
   * `false`: no `mode: 'command'` buttons (prefilled user input). Ones with an interactive payload
   * (`prefix:session:id`) become callback buttons, the others are written as text.
   */
  readonly commandButtons?: false;
}

/** Answers synchronously from the Endpoint's own state; `undefined` keeps the static declaration. */
export type EndpointInteractiveLimitsResolver =
  (conversation: ConversationRef) => EndpointInteractiveLimits | undefined;
