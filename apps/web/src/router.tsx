import { createHashRouter } from 'react-router';
import { AppLayout } from './routes/app-layout';
import { HomePage } from './routes/home';
import { NotFoundPage } from './routes/not-found';
import { SettingsPage } from './routes/settings';

/**
 * Hash URLs (/#/settings) so deep links work offline and on GitHub Pages.
 * Route names follow the mockup artboards; see plan/screens.md.
 */
export const router = createHashRouter([
  {
    element: <AppLayout />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);
