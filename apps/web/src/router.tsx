import { lazy, type ReactNode, Suspense } from 'react';
import { createHashRouter } from 'react-router';
import { RouteCrashScreen } from './components/crash-screen';
import { RequireHousehold } from './components/require-household';
import { Loading } from './components/screen';
import { AccountDetailPage } from './routes/accounts/account-detail';
import { AccountsPage } from './routes/accounts/accounts';
import { CorrectBalancePage } from './routes/accounts/correct-balance';
import { EditAccountPage } from './routes/accounts/edit-account';
import { NewAccountPage } from './routes/accounts/new-account';
import { ResolveGapPage } from './routes/accounts/resolve-gap';
import { AllocatePage } from './routes/allocate/allocate';
import { CloseWeekPage } from './routes/allocate/close-week';
import { AppLayout, PlainLayout } from './routes/app-layout';
import { ExpensePage } from './routes/expense';
import { MyReportsPage } from './routes/feedback/my-reports';
import { ReportFormPage } from './routes/feedback/report-form';
import { EntryDetailPage } from './routes/history/entry-detail';
import { HistoryPage } from './routes/history/history';
import { ReviewPage } from './routes/history/review';
import { HomePage } from './routes/home';
import { EditIncomePage } from './routes/income/edit-income';
import { IncomeSourcesPage } from './routes/income/income-sources';
import { LogUnexpectedPage } from './routes/income/log-unexpected';
import { NewIncomePage } from './routes/income/new-income';
import { LoansPage } from './routes/loans/loans';
import { NewLoanPage } from './routes/loans/new-loan';
import { RepayLoanPage } from './routes/loans/repay-loan';
import { MoveMoneyPage } from './routes/move-money';
import { NotFoundPage } from './routes/not-found';
import { PlacementPage } from './routes/placement';
import { ReconcilePage } from './routes/reconcile';
import { SettingsPage } from './routes/settings';
import { SetupAccountsPage } from './routes/setup/accounts';
import { StartingBalancesPage } from './routes/setup/balances';
import { SetupBasicsPage } from './routes/setup/basics';
import { SetupSubsectionsPage } from './routes/setup/subsections';
import { LogSpendPage } from './routes/spending/log-spend';
import { SpendingPage } from './routes/spending/spending';
import { EditSubsectionPage, NewSubsectionPage } from './routes/subsections/edit-subsection';
import { EditLineItemPage, NewLineItemPage } from './routes/subsections/line-item';
import { MoveBetweenPage } from './routes/subsections/move-between';
import { SubsectionPage } from './routes/subsections/subsection';
import { SubsectionsPage } from './routes/subsections/subsections';
import { UnassignedPage } from './routes/unassigned';
import { V2AddMovementPage } from './routes/v2/add-movement';
import { V2BucketFormPage, V2BucketPage } from './routes/v2/bucket';
import { V2BucketsPage } from './routes/v2/buckets';
import { V2CountPage } from './routes/v2/count';
import { V2EditMovementPage, V2HistoryPage, V2MovementPage } from './routes/v2/history';
import { V2HomePage } from './routes/v2/home';
import { RequireV2Household, V2Layout } from './routes/v2/layout';
import { V2LoanPage, V2PayLoanPage } from './routes/v2/loan';
import { V2EditLocationPage, V2LocationPage } from './routes/v2/location';
import { V2LocationsPage, V2NewLocationPage } from './routes/v2/locations';
import { V2EditPlanPage, V2OccurrencePage, V2PlanPage, V2RecordOccurrencePage } from './routes/v2/plan';
import { V2SettingsPage } from './routes/v2/settings';
import { V2SetupPage } from './routes/v2/setup';
import { V2ShortcutFormPage, V2ShortcutsPage } from './routes/v2/shortcuts';

// The triage page (M18) and its code load only when /admin opens.
const AdminLayout = lazy(() => import('./routes/admin/admin-layout').then((m) => ({ default: m.AdminLayout })));
const AdminListPage = lazy(() => import('./routes/admin/admin-list').then((m) => ({ default: m.AdminListPage })));
const AdminReportPage = lazy(() => import('./routes/admin/admin-report').then((m) => ({ default: m.AdminReportPage })));

function AdminRoute({ page }: { page: ReactNode }) {
  return <Suspense fallback={<Loading />}>{page}</Suspense>;
}

/**
 * Hash URLs (/#/settings) so deep links work offline and on GitHub Pages.
 * Route names follow the mockup artboards; see plan/screens.md.
 */
export const router = createHashRouter([
  {
    // Any screen that throws shows the crash screen (M17).
    errorElement: <RouteCrashScreen />,
    children: [
      // The developer's triage page (M18): loaded only when opened, not linked from the app.
      {
        path: 'admin',
        element: (
          <Suspense fallback={<Loading />}>
            <AdminLayout />
          </Suspense>
        ),
        children: [
          { index: true, element: <AdminRoute page={<AdminListPage />} /> },
          { path: ':id', element: <AdminRoute page={<AdminReportPage />} /> },
        ],
      },
      // v2 (plan/v2/spec.md): its own layout, database and theme, under /v2.
      {
        path: 'v2',
        element: <V2Layout />,
        children: [
          { path: 'setup', element: <V2SetupPage /> },
          {
            element: <RequireV2Household />,
            children: [
              { index: true, element: <V2HomePage /> },
              { path: 'move', element: <V2AddMovementPage /> },
              { path: 'plan', element: <V2PlanPage /> },
              { path: 'count', element: <V2CountPage /> },
              { path: 'loans/:id', element: <V2LoanPage /> },
              { path: 'loans/:id/pay', element: <V2PayLoanPage /> },
              { path: 'plans/:id/edit', element: <V2EditPlanPage /> },
              { path: 'coming/:id/:dueOn', element: <V2OccurrencePage /> },
              { path: 'coming/:id/:dueOn/record', element: <V2RecordOccurrencePage /> },
              { path: 'history', element: <V2HistoryPage /> },
              { path: 'movements/:id', element: <V2MovementPage /> },
              { path: 'movements/:id/edit', element: <V2EditMovementPage /> },
              { path: 'locations', element: <V2LocationsPage /> },
              { path: 'locations/new', element: <V2NewLocationPage /> },
              { path: 'locations/:id', element: <V2LocationPage /> },
              { path: 'locations/:id/edit', element: <V2EditLocationPage /> },
              { path: 'buckets', element: <V2BucketsPage /> },
              { path: 'buckets/new', element: <V2BucketFormPage /> },
              { path: 'buckets/:id', element: <V2BucketPage /> },
              { path: 'buckets/:id/edit', element: <V2BucketFormPage /> },
              { path: 'settings', element: <V2SettingsPage /> },
              { path: 'shortcuts', element: <V2ShortcutsPage /> },
              { path: 'shortcuts/new', element: <V2ShortcutFormPage /> },
              { path: 'shortcuts/:id', element: <V2ShortcutFormPage /> },
            ],
          },
        ],
      },
      {
        element: <PlainLayout />,
        children: [
          { path: 'feedback', element: <MyReportsPage /> },
          { path: 'feedback/new', element: <ReportFormPage /> },
          // The e2e build only: a screen that throws, to test the crash screen.
          ...(import.meta.env.VITE_E2E === '1' ? [{ path: 'e2e/crash', element: <ThrowWhileRendering /> }] : []),
        ],
      },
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
              { path: 'income/unexpected', element: <LogUnexpectedPage /> },
              { path: 'income/:id', element: <EditIncomePage /> },
              { path: 'subsections', element: <SubsectionsPage /> },
              { path: 'subsections/new', element: <NewSubsectionPage /> },
              { path: 'subsections/move', element: <MoveBetweenPage /> },
              { path: 'subsections/:id', element: <SubsectionPage /> },
              { path: 'subsections/:id/bills', element: <SubsectionPage bills /> },
              { path: 'subsections/:id/edit', element: <EditSubsectionPage /> },
              { path: 'subsections/:id/bills/new', element: <NewLineItemPage /> },
              { path: 'subsections/:id/bills/:lineItemId', element: <EditLineItemPage /> },
              { path: 'accounts', element: <AccountsPage /> },
              { path: 'accounts/new', element: <NewAccountPage /> },
              { path: 'accounts/:id', element: <AccountDetailPage /> },
              { path: 'accounts/:id/edit', element: <EditAccountPage /> },
              { path: 'accounts/:id/correct', element: <CorrectBalancePage /> },
              { path: 'accounts/:locationId/resolve', element: <ResolveGapPage /> },
              { path: 'allocate/:incomeSourceId', element: <AllocatePage /> },
              { path: 'allocate/:incomeSourceId/close-week', element: <CloseWeekPage /> },
              { path: 'spending', element: <SpendingPage /> },
              { path: 'spending/log', element: <LogSpendPage /> },
              { path: 'spending/log/:entryId', element: <LogSpendPage /> },
              { path: 'expense', element: <ExpensePage /> },
              { path: 'unassigned', element: <UnassignedPage /> },
              { path: 'reconcile', element: <ReconcilePage /> },
              { path: 'move', element: <MoveMoneyPage /> },
              { path: 'placement', element: <PlacementPage /> },
              { path: 'loans', element: <LoansPage /> },
              { path: 'loans/new', element: <NewLoanPage /> },
              { path: 'loans/:id/repay', element: <RepayLoanPage /> },
              { path: 'history', element: <HistoryPage /> },
              { path: 'history/:entryId', element: <EntryDetailPage /> },
              { path: 'review/:month', element: <ReviewPage /> },
            ],
          },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
]);

function ThrowWhileRendering(): never {
  throw new Error('Test crash for the crash screen');
}
