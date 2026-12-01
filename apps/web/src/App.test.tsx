import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import type { Task } from '@kanban/shared';
import { expect, it, vi } from 'vitest';
import { App } from './App';
import { db } from './test-server';
import { FakeEventSource, server } from './test-setup';

const seed = (over: Partial<Task> = {}): Task => {
  const t: Task = {
    id: crypto.randomUUID(),
    title: 'Existing',
    description: '',
    priority: 'low',
    assignee: 'Ada Lovelace',
    status: 'todo',
    position: 1,
    updatedAt: new Date().toISOString(),
    version: 1,
    ...over,
  };
  db.set(t.id, t);
  return t;
};

const column = (name: string) => within(screen.getByRole('region', { name }));

/** A handler that waits for `release()` and then fails with 500. */
function failLater(method: 'post' | 'patch' | 'delete', path: string) {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  server.use(
    http[method](path, async () => {
      await gate;
      return HttpResponse.json({ error: 'Injected failure' }, { status: 500 });
    }),
  );
  return () => release();
}

async function renderBoard() {
  render(<App />);
  await screen.findAllByRole('list');
}

it('renders the four columns in order with counts and card details', async () => {
  seed();
  await renderBoard();
  const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
  expect(headings).toEqual(['Backlog', 'Todo', 'In Progress', 'Done']);
  expect(column('Todo').getByLabelText('1 tasks')).toBeInTheDocument();
  expect(column('Todo').getByText('Existing')).toBeInTheDocument();
  expect(column('Todo').getByText('low')).toBeInTheDocument();
  expect(column('Todo').getByText('AL')).toBeInTheDocument();
});

it('shows an error state with retry when the board fails to load', async () => {
  server.use(
    http.get('/api/board', () => HttpResponse.json({ error: 'down' }, { status: 500 }), {
      once: true,
    }),
  );
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
  expect(await screen.findAllByRole('list')).toHaveLength(4);
});

it('creates a task', async () => {
  await renderBoard();
  fireEvent.change(column('Backlog').getByLabelText('New task in Backlog'), {
    target: { value: '  Write tests ' },
  });
  fireEvent.click(column('Backlog').getByRole('button', { name: 'Add' }));
  expect(column('Backlog').getByText('Write tests')).toBeInTheDocument();
  await waitFor(() =>
    expect([...db.values()]).toMatchObject([{ title: 'Write tests', status: 'backlog' }]),
  );
});

it('edits a task in the drawer', async () => {
  const t = seed();
  await renderBoard();
  fireEvent.click(screen.getByRole('button', { name: /^Existing/ }));
  const dialog = within(screen.getByRole('dialog', { name: 'Task details' }));
  const title = dialog.getByLabelText('Title');
  fireEvent.change(title, { target: { value: 'Renamed' } });
  fireEvent.blur(title);
  fireEvent.change(dialog.getByLabelText('Status'), { target: { value: 'done' } });
  await waitFor(() =>
    expect(db.get(t.id)).toMatchObject({ title: 'Renamed', status: 'done', version: 3 }),
  );
  expect(column('Done').getByText('Renamed')).toBeInTheDocument();
  expect(column('Todo').queryByText('Renamed')).not.toBeInTheDocument();
});

// Esc is handled natively by the modal <dialog> (jsdom can't simulate it).
it('closes the drawer', async () => {
  seed();
  await renderBoard();
  fireEvent.click(screen.getByRole('button', { name: /^Existing/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('deletes a task after confirmation', async () => {
  const t = seed();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  await renderBoard();
  fireEvent.click(screen.getByRole('button', { name: /^Existing/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete task' }));
  expect(db.has(t.id)).toBe(true); // cancelled
  fireEvent.click(screen.getByRole('button', { name: 'Delete task' }));
  expect(screen.queryByText('Existing')).not.toBeInTheDocument();
  await waitFor(() => expect(db.has(t.id)).toBe(false));
  confirm.mockRestore();
});

it('rolls back a failed create and offers Retry', async () => {
  const release = failLater('post', '/api/tasks');
  await renderBoard();
  fireEvent.change(column('Todo').getByLabelText('New task in Todo'), {
    target: { value: 'Doomed' },
  });
  fireEvent.click(column('Todo').getByRole('button', { name: 'Add' }));
  expect(column('Todo').getByText('Doomed')).toBeInTheDocument(); // optimistic
  release();
  await waitFor(() => expect(column('Todo').queryByText('Doomed')).not.toBeInTheDocument());
  expect(await screen.findByText(/Create failed: Injected failure/)).toBeInTheDocument();

  server.resetHandlers(); // the retry succeeds
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await column('Todo').findByText('Doomed')).toBeInTheDocument();
  await waitFor(() => expect(db.size).toBe(1));
});

it('rolls back a failed edit', async () => {
  seed({ priority: 'low' });
  const release = failLater('patch', '/api/tasks/:id');
  await renderBoard();
  fireEvent.click(screen.getByRole('button', { name: /^Existing/ }));
  fireEvent.change(screen.getByLabelText('Priority'), { target: { value: 'high' } });
  expect(column('Todo').getByText('high')).toBeInTheDocument();
  release();
  await waitFor(() => expect(column('Todo').getByText('low')).toBeInTheDocument());
  expect(screen.getByLabelText('Priority')).toHaveValue('low');
  expect(await screen.findByText(/Update failed/)).toBeInTheDocument();
});

it('rolls back a failed delete', async () => {
  seed();
  vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
  const release = failLater('delete', '/api/tasks/:id');
  await renderBoard();
  fireEvent.click(screen.getByRole('button', { name: /^Existing/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete task' }));
  expect(screen.queryByText('Existing')).not.toBeInTheDocument();
  release();
  expect(await column('Todo').findByText('Existing')).toBeInTheDocument();
  expect(await screen.findByText(/Delete failed/)).toBeInTheDocument();
});

it('applies remote changes without a reload', async () => {
  const t = seed();
  await renderBoard();
  const meta = { id: 2, clientId: 'other-tab', mutationId: null };
  FakeEventSource.last?.emit({
    type: 'task.updated',
    task: { ...t, title: 'Changed elsewhere', version: 2 },
    ...meta,
  });
  expect(await column('Todo').findByText('Changed elsewhere')).toBeInTheDocument();
  FakeEventSource.last?.emit({ type: 'task.deleted', taskId: t.id, version: 3, ...meta });
  await waitFor(() =>
    expect(column('Todo').queryByText('Changed elsewhere')).not.toBeInTheDocument(),
  );
});
