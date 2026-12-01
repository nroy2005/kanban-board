# Machine Coding Round – Collaborative Kanban Board

- Duration: 1 day
- Stack: React + TypeScript (frontend), Node.js (backend), database of your choice
- Coding agents: allowed

## Problem statement

Build a collaborative Kanban board for a project management application. Several users can view and change the same board at once, and changes made by others must appear without a page reload.

The board has four columns, in this order: Backlog, Todo, In Progress and Done.

```ts
type Task = {
  id: string;
  title: string;
  description: string;
  priority: "low" | "medium" | "high";
  assignee: string;
  status: string;    // column the task belongs to
  position: number;  // order within the column
  updatedAt: string; // ISO timestamp
};
```

## Requirements

1. **Board** – Fetch the board from the API and display tasks grouped by status. Support creating, editing and deleting tasks.
2. **Drag and drop** – Move tasks between columns. Reorder tasks within a column. Persist the new status and position through the API.
3. **Search and filters** – Search tasks by title. Filter by priority and by assignee. Search and both filters must work together.
4. **Task details** – Clicking a task opens a detail drawer or modal. Show and edit description, priority, assignee and status.
5. **Optimistic updates** – Dragging or updating a task changes the UI immediately. If the API request fails, roll the change back and show an error.
6. **Real-time collaboration** – The backend streams events when another user creates, updates or deletes a task. Apply those events to the board without reloading the page.
7. **URL state** – Reflect the search text and filters in URL query parameters. Refreshing the page must restore them.

## API

```
GET    /api/board
POST   /api/tasks
PATCH  /api/tasks/:id
DELETE /api/tasks/:id
GET    /api/events
```

The API may occasionally fail to test error handling.

## Important considerations

The board is collaborative, so another user may modify a task while the current user is interacting with it. Avoid unnecessarily overwriting local/optimistic changes when processing real-time events.

## Submission

Submit a link to the Git repository and a link to the deployed application by end of day. Include a short README.md covering:

- How to install and run the project.
- What is complete and what is not.
- How optimistic updates and rollback were handled.
- How real-time events were handled without overwriting local changes.
- Which coding agents were used, if any.
