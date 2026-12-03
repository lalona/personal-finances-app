import '@fontsource-variable/inter';
import '@fontsource-variable/space-grotesk';
import './index.css';
import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { queryClient } from './lib/query-client';
import { router } from './router';
import { startSync } from './sync/controller';

// Ask the browser not to evict our data when the device is low on space.
void navigator.storage?.persist?.();

startSync();

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
