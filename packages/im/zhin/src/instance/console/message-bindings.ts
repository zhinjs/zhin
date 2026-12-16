import type { RuntimeMessageEventSource, RuntimeSceneEventSource } from '@zhin.js/core/runtime';
import type { ConsoleEventHub } from '@zhin.js/host-http';
import type { DatabaseHost } from '@zhin.js/plugin-runtime';
import { publishMessageEvent } from './events.js';
import { InboxEndpointNames, InboxMessageRecorder, type InboxRuntimePort } from './inbox.js';
import { reactionFactFromSceneSignal, recordConsoleReaction } from './reactions.js';

export interface ConsoleMessageRuntimePort extends InboxRuntimePort {
  readonly messageEvents: RuntimeMessageEventSource;
  /** Stored scene facts; message reactions are pushed to and recorded for the Console chat. */
  readonly sceneEvents?: RuntimeSceneEventSource;
}

interface MessageBinding {
  refs: number;
  readonly dispose: () => void;
}

export interface ConsoleMessageBindingsOptions {
  readonly hub: ConsoleEventHub;
  readonly databaseHost?: DatabaseHost;
}

/** Owns the process-level IM message subscription shared by overlapping generations. */
export class ConsoleMessageBindings {
  readonly #bindings = new WeakMap<ConsoleMessageRuntimePort, MessageBinding>();
  readonly #hub: ConsoleEventHub;
  readonly #databaseHost?: DatabaseHost;

  constructor(options: ConsoleMessageBindingsOptions) {
    this.#hub = options.hub;
    this.#databaseHost = options.databaseHost;
  }

  acquire(im: ConsoleMessageRuntimePort): () => void {
    const existing = this.#bindings.get(im);
    if (existing) {
      existing.refs += 1;
      return () => this.#release(im, existing);
    }

    const names = new InboxEndpointNames(im);
    const inbox = this.#databaseHost
      ? new InboxMessageRecorder(names, this.#databaseHost)
      : undefined;
    const unsubscribe = im.messageEvents.subscribe((event) => {
      publishMessageEvent(this.#hub, event);
      inbox?.record(event);
    });
    const unsubscribeScene = im.sceneEvents?.subscribe((signal) => {
      const fact = reactionFactFromSceneSignal(signal, (capabilityId) => names.get(capabilityId));
      if (fact) recordConsoleReaction(this.#hub, this.#databaseHost, fact);
    });
    const binding: MessageBinding = {
      refs: 1,
      dispose: () => {
        unsubscribe();
        unsubscribeScene?.();
      },
    };
    this.#bindings.set(im, binding);
    return () => this.#release(im, binding);
  }

  #release(im: ConsoleMessageRuntimePort, binding: MessageBinding): void {
    if (this.#bindings.get(im) !== binding) return;
    binding.refs -= 1;
    if (binding.refs > 0) return;
    this.#bindings.delete(im);
    binding.dispose();
  }
}
