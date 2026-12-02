import { createHashRouter } from 'react-router';
import { RequireHousehold } from './components/require-household';
import { AccountsPage } from './routes/accounts/accounts';
import { NewAccountPage } from './routes/accounts/new-account';
import { AppLayout } from './routes/app-layout';
import { HomePage } from './routes/home';
import { EditIncomePage } from './routes/income/edit-income';
import { IncomeSourcesPage } from './routes/income/income-sources';
import { NewIncomePage } from './routes/income/new-income';
import { NotFoundPage } from './routes/not-found';
import { SettingsPage } from './routes/settings';
import { SetupAccountsPage } from './routes/setup/accounts';
import { StartingBalancesPage } from './routes/setup/balances';
import { SetupBasicsPage } from './routes/setup/basics';
import { SetupSubsectionsPage } from './routes/setup/subsections';
import { EditSubsectionPage, NewSubsectionPage } from './routes/subsections/edit-subsection';
import { EditLineItemPage, NewLineItemPage } from './routes/subsections/line-item';
import { SubsectionPage } from './routes/subsections/subsection';
import { SubsectionsPage } from './routes/subsections/subsections';

/**
 * Hash URLs (/#/settings) so deep links work offline and on GitHub Pages.
 * Route names follow the mockup artboards; see plan/screens.md.
 */
export const router = createHashRouter([
  {
    element: <AppLayout />,
    children: [
      { path: 'settings', element: <SettingsPage /> },
      { path: 'setup/basics', element: <SetupBasicsPage /> },
      {
        element: <RequireHousehold />,
        children: [
          { index: true, element: <HomePage /> },
          { path: 'setup/accounts', element: <SetupAccountsPage /> },
          { path: 'setup/subsections', element: <SetupSubsectionsPage /> },
          { path: 'setup/balances', element: <StartingBalancesPage /> },
          { path: 'income', element: <IncomeSourcesPage /> },
          { path: 'income/new', element: <NewIncomePage /> },
          { path: 'income/:id', element: <EditIncomePage /> },
          { path: 'subsections', element: <SubsectionsPage /> },
          { path: 'subsections/new', element: <NewSubsectionPage /> },
          { path: 'subsections/:id', element: <SubsectionPage /> },
          { path: 'subsections/:id/bills', element: <SubsectionPage bills /> },
          { path: 'subsections/:id/edit', element: <EditSubsectionPage /> },
          { path: 'subsections/:id/bills/new', element: <NewLineItemPage /> },
          { path: 'subsections/:id/bills/:lineItemId', element: <EditLineItemPage /> },
          { path: 'accounts', element: <AccountsPage /> },
          { path: 'accounts/new', element: <NewAccountPage /> },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);
