/** First run: until a household exists, every screen except Settings sends you to setup. */
import { Navigate, Outlet } from 'react-router';
import { LoadError, Loading } from '@/components/screen';
import { useHousehold } from '@/lib/queries';

export function RequireHousehold() {
  const household = useHousehold();
  if (household.isPending) return <Loading />;
  if (household.error) return <LoadError error={household.error} />;
  if (!household.data) return <Navigate to="/setup/basics" replace />;
  return <Outlet />;
}
