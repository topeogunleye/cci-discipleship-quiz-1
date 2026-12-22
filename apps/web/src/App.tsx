import { useEffect, useState } from 'react';
import { loadManifest, type PipelineManifest } from './content';

export default function App() {
  const [manifest, setManifest] = useState<PipelineManifest | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadManifest()
      .then(setManifest)
      .catch((e: Error) => setError(e.message));
  }, []);

  return (
    <main className="min-h-screen bg-surface text-slate-900 p-6">
      <h1 className="text-2xl font-bold text-brand">DiscipleOS</h1>
      {error && <p className="mt-4 text-red-700">{error}</p>}
      {manifest ? (
        <p className="mt-4">
          Loaded content manifest: {manifest.counts.decks} decks, {manifest.counts.questions} questions.
        </p>
      ) : (
        !error && <p className="mt-4">Loading content…</p>
      )}
    </main>
  );
}
