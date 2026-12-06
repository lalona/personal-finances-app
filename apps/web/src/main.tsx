import '@fontsource-variable/inter';
import '@fontsource-variable/space-grotesk';
import './index.css';
import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { startFeedbackQueue } from './feedback';
import { record, startDiagnostics } from './lib/diagnostics';
import { queryClient } from './lib/query-client';
import { router } from './router';
import { startSync } from './sync/controller';

// Ask the browser not to evict our data when the device is low on space.
void navigator.storage?.persist?.();

startDiagnostics(__APP_VERSION__);
// Route changes, as patterns (/subsections/:id): never query values.
let lastPath = router.state.location.pathname;
record('route', lastPath);
router.subscribe((state) => {
  if (state.location.pathname === lastPath) return;
  lastPath = state.location.pathname;
  record('route', lastPath);
});
startSync();
startFeedbackQueue();

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
