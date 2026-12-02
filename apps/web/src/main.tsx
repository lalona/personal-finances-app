import '@fontsource-variable/inter';
import '@fontsource-variable/space-grotesk';
import './index.css';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { router } from './router';

// Ask the browser not to evict our data when the device is low on space.
void navigator.storage?.persist?.();

const queryClient = new QueryClient({
  defaultOptions: {
    // Data is local: there is no server to refetch from, so don't refetch on focus.
    queries: { staleTime: Number.POSITIVE_INFINITY, refetchOnWindowFocus: false, retry: false },
  },
});

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
