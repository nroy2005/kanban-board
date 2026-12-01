import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { expect, it } from 'vitest';
import { POSITION_GAP, type Task } from '@kanban/shared';
import { App } from './App';
import { db } from './test-server';
import { useBoardFilters } from './useBoardFilters';

const seed = (title: string, over: Partial<Task> = {}) => {
  const t: Task = {
    id: crypto.randomUUID(),
    title,
    description: '',
    priority: 'medium',
    assignee: 'Asha',
    status: 'todo',
    position: db.size + 1,
    updatedAt: new Date().toISOString(),
    version: 1,
    ...over,
  };
  db.set(t.id, t);
};

function LocationProbe() {
  return <output data-testid="location">{useLocation().search}</output>;
}
const urlSearch = () => screen.getByTestId('location').textContent;
const urlParam = (key: string) => new URLSearchParams(urlSearch()).get(key);

/** Renders the app at `url`, like a fresh page load (or a refresh). */
async function openAt(url: string) {
  render(
    <MemoryRouter initialEntries={[url]}>
      <App />
      <LocationProbe />
    </MemoryRouter>,
  );
  await screen.findAllByRole('list');
}

const todo = () => within(screen.getByRole('region', { name: 'Todo' }));
const visibleTitles = () =>
  screen.queryAllByRole('listitem').map((li) => li.querySelector('.font-medium')?.textContent);

function seedBoard() {
  seed('Fix drag flicker', { priority: 'high', assignee: 'Meera' });
  seed('Fix login', { priority: 'low', assignee: 'Karan' });
  seed('Dark mode', { priority: 'high', assignee: 'Karan' });
  seed('Fix CSV export', { priority: 'high', assignee: 'Karan', status: 'done' });
}

it('restores search and filters from the URL on load (refresh)', async () => {
  seedBoard();
  await openAt('/?q=FIX&priority=high&assignee=Karan');
  expect(screen.getByRole('searchbox')).toHaveValue('FIX');
  expect(screen.getByRole('checkbox', { name: 'high' })).toBeChecked();
  expect(screen.getByRole('checkbox', { name: 'low' })).not.toBeChecked();
  expect(screen.getByRole('checkbox', { name: 'Karan' })).toBeChecked();
  await waitFor(() => expect(visibleTitles()).toEqual(['Fix CSV export']));
  // Counts show filtered/total.
  expect(todo().getByText('0 of 3 tasks shown')).toBeInTheDocument();
  expect(todo().getByText('0/3')).toHaveAttribute('aria-hidden', 'true');
});

it('writes debounced search and toggled filters to the URL', async () => {
  seedBoard();
  await openAt('/');
  expect(todo().getByText('3 tasks')).toBeInTheDocument();

  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'fix' } });
  expect(urlSearch()).toBe(''); // not yet: debounced
  await waitFor(() => expect(urlSearch()).toBe('?q=fix'));
  await waitFor(() =>
    expect(visibleTitles()).toEqual(['Fix drag flicker', 'Fix login', 'Fix CSV export']),
  );

  fireEvent.click(screen.getByRole('checkbox', { name: 'high' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'medium' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Meera' }));
  expect(urlParam('priority')).toBe('medium,high');
  expect(urlParam('assignee')).toBe('Meera');
  await waitFor(() => expect(visibleTitles()).toEqual(['Fix drag flicker']));
  expect(todo().getByText('1 of 3 tasks shown')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('checkbox', { name: 'medium' })); // toggle off
  expect(urlParam('priority')).toBe('high');
});

it('offers assignees from the tasks and clears everything', async () => {
  seedBoard();
  await openAt('/?q=dark&priority=low');
  const assignees = within(screen.getByRole('group', { name: 'Assignee' }));
  expect(assignees.getAllByRole('checkbox').map((c) => c.closest('label')?.textContent)).toEqual([
    'Karan',
    'Meera',
  ]);
  await waitFor(() => expect(visibleTitles()).toEqual([]));

  fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
  expect(urlSearch()).toBe('');
  expect(screen.getByRole('searchbox')).toHaveValue('');
  await waitFor(() => expect(visibleTitles()).toHaveLength(4));
  expect(screen.queryByRole('button', { name: 'Clear' })).not.toBeInTheDocument();
});

it('places a new task after the full column, not the last visible card', async () => {
  seedBoard();
  await openAt('/?priority=low'); // shows only "Fix login" (position 2) in Todo; "Dark mode" is 3
  fireEvent.change(todo().getByLabelText('New task in Todo'), { target: { value: 'New one' } });
  fireEvent.click(todo().getByRole('button', { name: 'Add' }));
  await waitFor(() =>
    expect([...db.values()].find((t) => t.title === 'New one')?.position).toBe(3 + POSITION_GAP),
  );
});

it('keeps both changes when two filter writes land before a re-render', () => {
  // A chip click followed by the debounced search firing before React Router re-renders.
  const { result } = renderHook(() => useBoardFilters(), { wrapper: MemoryRouter });
  act(() => {
    result.current[1]({ priority: ['high'] });
    result.current[1]({ q: 'fix' }); // same, stale setFilters closure
  });
  expect(result.current[0]).toEqual({ q: 'fix', priority: ['high'], assignee: [] });
});
