import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import type { Priority, Status } from '@kanban/shared';

// Every test makes uniquely named tasks and deletes them afterwards (shared dev database).
const created: string[] = [];
const noFail = { 'X-No-Fail': '1' };

async function apiCreate(
  request: APIRequestContext,
  title: string,
  over: { status?: Status; priority?: Priority } = {},
) {
  const id = crypto.randomUUID();
  const res = await request.post('/api/tasks', {
    headers: noFail,
    data: { id, title, status: 'todo', position: 1, ...over },
  });
  expect(res.status()).toBe(201);
  created.push(id);
  return id;
}

test.afterEach(async ({ request }) => {
  for (const id of created.splice(0)) {
    await request.delete(`/api/tasks/${id}`, { headers: noFail }); // 404 if a test deleted it
  }
});

const unique = (label: string) => `e2e ${label} ${crypto.randomUUID().slice(0, 8)}`;
const column = (page: Page, name: string) => page.getByRole('region', { name, exact: true });

/** Board loaded and the event stream open, so remote changes can arrive. */
async function openBoard(page: Page, path = '/') {
  await page.goto(path);
  await expect(page.getByRole('status').filter({ hasText: 'Live' })).toBeVisible();
  await expect(column(page, 'Todo').getByRole('list')).toBeVisible();
}

test('a task created in one browser appears in another without reload', async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  await openBoard(a);
  await openBoard(b);

  const title = unique('create');
  const todoA = column(a, 'Todo');
  await todoA.getByLabel('New task in Todo').fill(title);
  await todoA.getByRole('button', { name: 'Add' }).click();
  await expect(todoA.getByText(title)).toBeVisible(); // optimistic

  await expect(column(b, 'Todo').getByText(title)).toBeVisible({ timeout: 5_000 });

  // Clean up through the UI's id: look it up from the board.
  const board = (await (await a.request.get('/api/board')).json()) as {
    tasks: { id: string; title: string }[];
  };
  const id = board.tasks.find((t) => t.title === title)?.id;
  expect(id).toBeDefined();
  if (id) created.push(id);
});

test('a card dragged to Done moves in the other browser and stays after reload', async ({
  browser,
  request,
}) => {
  const title = unique('drag');
  await apiCreate(request, title);
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  await openBoard(a);
  await openBoard(b);
  await expect(column(b, 'Todo').getByText(title)).toBeVisible();

  // dnd-kit's PointerSensor needs real pointer moves (activation distance 5 px).
  const card = column(a, 'Todo').getByRole('button', { name: new RegExp(`^${title}`) });
  const target = column(a, 'Done').getByRole('list');
  const from = await card.boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) throw new Error('card or Done column not visible');
  await a.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await a.mouse.down();
  await a.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2, { steps: 5 });
  await a.mouse.move(to.x + to.width / 2, to.y + to.height - 5, { steps: 20 });
  await a.mouse.up();

  await expect(column(a, 'Done').getByText(title)).toBeVisible();
  await expect(column(b, 'Done').getByText(title)).toBeVisible({ timeout: 5_000 });
  await expect(column(b, 'Todo').getByText(title)).toHaveCount(0);

  await b.reload();
  await expect(column(b, 'Done').getByText(title)).toBeVisible();
  await expect(column(b, 'Todo').getByText(title)).toHaveCount(0);
});

test('search and filters in the URL survive a reload', async ({ page, request }) => {
  const title = unique('filter');
  await apiCreate(request, title, { priority: 'high' });
  await apiCreate(request, `${title} low`, { priority: 'low' });

  await openBoard(page);
  await page.getByRole('searchbox').fill(title);
  // Click the visible chip, as a user would; the checkbox inside is visually hidden.
  await page
    .getByRole('group', { name: 'Priority' })
    .locator('label', { hasText: /^high$/ })
    .click();
  await expect(page).toHaveURL(/priority=high/);
  await expect(page).toHaveURL(/q=e2e/);

  const check = async () => {
    await expect(page.getByRole('searchbox')).toHaveValue(title);
    await expect(page.getByRole('checkbox', { name: 'high' })).toBeChecked();
    await expect(column(page, 'Todo').getByText(title, { exact: true })).toBeVisible();
    await expect(column(page, 'Todo').getByText(`${title} low`)).toHaveCount(0);
  };
  await check();
  await page.reload();
  await check();
});
