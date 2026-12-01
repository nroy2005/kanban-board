// Temporary dev-only mock API (see handlers.ts). Delete after feat/api merges.
import { createRoot } from 'react-dom/client';
import { setupWorker } from 'msw/browser';
import { positionBetween, type Priority, type Status } from '@kanban/shared';
import { db, handlers, mockConfig } from './handlers';

const KEY = 'mock:failureRate';

function seed() {
  const rows: [string, Status, Priority, string][] = [
    ['Write the brief', 'done', 'low', 'Ada Lovelace'],
    ['Design the store', 'in_progress', 'high', 'Grace Hopper'],
    ['Add drag and drop', 'todo', 'medium', ''],
    ['Real-time sync', 'backlog', 'high', 'Alan Turing'],
  ];
  rows.forEach(([title, status, priority, assignee], i) => {
    const id = crypto.randomUUID();
    db.set(id, {
      id,
      title,
      description: '',
      priority,
      assignee,
      status,
      position: positionBetween(i),
      updatedAt: new Date().toISOString(),
      version: 1,
    });
  });
}

function FailureRateToggle() {
  return (
    <label className="fixed bottom-2 left-2 rounded bg-amber-100 px-2 py-1 text-xs text-amber-900 shadow">
      Mock FAILURE_RATE{' '}
      <select
        defaultValue={String(mockConfig.failureRate)}
        onChange={(e) => {
          mockConfig.failureRate = Number(e.target.value);
          try {
            localStorage.setItem(KEY, e.target.value);
          } catch {
            // storage blocked: the toggle still works for this page load
          }
        }}
      >
        {['0', '0.1', '0.5', '1'].map((v) => (
          <option key={v}>{v}</option>
        ))}
      </select>
    </label>
  );
}

export async function startMocks() {
  try {
    mockConfig.failureRate = Number(localStorage.getItem(KEY) ?? 0) || 0;
  } catch {
    // ignore
  }
  seed();
  await setupWorker(...handlers).start({ onUnhandledFrame: 'bypass' });
  const el = document.body.appendChild(document.createElement('div'));
  createRoot(el).render(<FailureRateToggle />);
}
