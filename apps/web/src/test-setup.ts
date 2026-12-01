import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { db, handlers, mockConfig } from './mocks/handlers';
import { useBoard } from './store';

export const server = setupServer(...handlers);

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
  db.clear();
  mockConfig.failureRate = 0;
  useBoard.setState({ server: {}, pending: [], status: 'loading' });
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
