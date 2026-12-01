import { STATUSES, STATUS_LABELS } from '@kanban/shared';

export function App() {
  return (
    <main className="min-h-screen bg-slate-100 p-6">
      <h1 className="mb-4 text-2xl font-semibold text-slate-900">Kanban Board</h1>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
        {STATUSES.map((s) => (
          <section key={s} className="rounded-lg bg-white p-4 shadow-sm">
            <h2 className="font-medium text-slate-700">{STATUS_LABELS[s]}</h2>
          </section>
        ))}
      </div>
    </main>
  );
}
