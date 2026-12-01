import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { MotionGlobalConfig } from 'motion/react';
import { afterAll, afterEach, beforeAll } from 'vitest';
import type { BoardEvent } from '@kanban/shared';
import { db, handlers } from './test-server';
import { useBoard } from './store';

export const server = setupServer(...handlers);

// Enter/exit animations finish instantly in tests.
MotionGlobalConfig.skipAnimations = true;

/** jsdom has no EventSource. Like the real server, it sends board.resync on connect. */
export class FakeEventSource {
  static readonly CLOSED = 2;
  static last: FakeEventSource | undefined;
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((m: MessageEvent<string>) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeEventSource.last = this;
    queueMicrotask(() => {
      this.onopen?.();
      this.emit({ type: 'board.resync', id: 1, clientId: null, mutationId: null });
    });
  }
  emit(e: BoardEvent) {
    this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(e) }));
  }
  close() {
    this.readyState = FakeEventSource.CLOSED;
  }
}
globalThis.EventSource = FakeEventSource as unknown as typeof EventSource;

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
  db.clear();
  useBoard.setState({ server: {}, pending: [], known: {}, live: false, status: 'loading' });
});
afterAll(() => server.close());

// jsdom lacks <dialog> modal methods.
HTMLDialogElement.prototype.showModal = function () {
  this.setAttribute('open', '');
};
HTMLDialogElement.prototype.close = function () {
  this.removeAttribute('open');
  this.dispatchEvent(new Event('close'));
};
