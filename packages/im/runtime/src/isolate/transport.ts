import { spawn, type ChildProcess } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { currentRuntime } from '@zhin.js/plugin-runtime/js-runtime';
import { isolateBootstrap } from './bootstrap.js';
import type { HostMessage, IsolateMessage } from './protocol.js';

export type IsolateMode = 'worker' | 'process';

export interface MessageTransport {
  send(message: IsolateMessage): void;
  onMessage(listener: (message: HostMessage) => void): void;
  onExit(listener: (error: Error) => void): void;
  close(): Promise<void>;
}

export function createTransport(mode: IsolateMode): MessageTransport {
  const source = `(${isolateBootstrap.toString()})()`;
  if (mode === 'worker') return new WorkerTransport(new Worker(source, { eval: true }));
  const child = currentRuntime().childCommand({ eval: source });
  return new ProcessTransport(spawn(child.command, [...child.args], {
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    serialization: 'advanced',
  }));
}

class WorkerTransport implements MessageTransport {
  constructor(private readonly worker: Worker) {}
  send(message: IsolateMessage): void { this.worker.postMessage(message); }
  onMessage(listener: (message: HostMessage) => void): void { this.worker.on('message', listener); }
  onExit(listener: (error: Error) => void): void {
    this.worker.once('error', listener);
    this.worker.once('exit', (code) => {
      if (code !== 0) listener(new Error(`Isolated Worker exited with code ${code}`));
    });
  }
  async close(): Promise<void> { await this.worker.terminate(); }
}

class ProcessTransport implements MessageTransport {
  constructor(private readonly child: ChildProcess) {}
  send(message: IsolateMessage): void {
    if (!this.child.send) throw new Error('Isolated process IPC is unavailable');
    this.child.send(message);
  }
  onMessage(listener: (message: HostMessage) => void): void { this.child.on('message', listener); }
  onExit(listener: (error: Error) => void): void {
    this.child.once('error', listener);
    this.child.once('exit', (code, signal) => {
      if (code !== 0) listener(new Error(`Isolated process exited (${code ?? signal})`));
    });
  }
  async close(): Promise<void> {
    if (this.child.exitCode !== null || this.child.signalCode !== null) return;
    this.child.kill();
    await new Promise<void>((resolve) => {
      let forceTimer: NodeJS.Timeout | undefined;
      const finish = () => {
        clearTimeout(killTimer);
        if (forceTimer) clearTimeout(forceTimer);
        this.child.off('exit', finish);
        resolve();
      };
      const killTimer = setTimeout(() => {
        if (this.child.exitCode !== null || this.child.signalCode !== null) {
          finish();
          return;
        }
        let killed = false;
        try { killed = this.child.kill('SIGKILL'); } catch { killed = false; }
        if (!killed) {
          finish();
          return;
        }
        // Keep waiting for OS reap/'exit', with a bounded fallback for uninterruptible children.
        forceTimer = setTimeout(finish, 1_000);
        forceTimer.unref?.();
      }, 2_000);
      killTimer.unref?.();
      this.child.once('exit', finish);
    });
  }
}
