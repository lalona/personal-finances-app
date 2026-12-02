import { Link } from 'react-router';

export function NotFoundPage() {
  return (
    <main className="p-5">
      <h1 className="font-display text-2xl font-semibold">Page not found</h1>
      <Link to="/" className="mt-2 inline-block text-sm font-semibold text-primary">
        Go home
      </Link>
    </main>
  );
}
