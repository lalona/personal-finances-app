/** The admin's list of reports (M18, `/admin`): newest first, filters by type and status, title search. */
import { filterTriage, REPORT_STATUSES, REPORT_TYPES, type ReportStatusValue, type ReportType } from '@sfa/core';
import { useQuery } from '@tanstack/react-query';
import { Mail } from 'lucide-react';
import { useId, useState } from 'react';
import { Link } from 'react-router';
import { Field, NativeSelect } from '@/components/form';
import { Badge, List, LoadError, Loading, Page } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { dateFormat, STATUS_LABELS, STATUS_TONES, TYPE_LABELS } from '@/feedback/labels';
import { useAdmin } from './admin-layout';

export const adminReportsKey = ['admin', 'reports'] as const;

export function AdminListPage() {
  const id = useId();
  const { backend, user } = useAdmin();
  const [type, setType] = useState<ReportType | 'all'>('all');
  const [status, setStatus] = useState<ReportStatusValue | 'all'>('all');
  const [search, setSearch] = useState('');
  const reports = useQuery({ queryKey: adminReportsKey, queryFn: () => backend.listReports(), staleTime: 0 });
  const shown = reports.data ? filterTriage(reports.data, { type, status, search }) : [];

  return (
    <Page className="pt-2">
      <header className="flex items-center justify-between gap-3 pt-2">
        <h1 className="font-display text-2xl font-semibold">Reports</h1>
        <Button variant="ghost" size="sm" onClick={() => void backend.signOut()}>
          Sign out
        </Button>
      </header>
      <p className="-mt-3 text-sm text-muted-foreground">Signed in as {user.email ?? user.uid}</p>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Type" htmlFor={`${id}-type`}>
          <NativeSelect id={`${id}-type`} value={type} onChange={(e) => setType(e.target.value as ReportType | 'all')}>
            <option value="all">All</option>
            {REPORT_TYPES.map((t) => (
              <option key={t} value={t}>
                {TYPE_LABELS[t]}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Status" htmlFor={`${id}-status`}>
          <NativeSelect
            id={`${id}-status`}
            value={status}
            onChange={(e) => setStatus(e.target.value as ReportStatusValue | 'all')}
          >
            <option value="all">All</option>
            {REPORT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      <Field label="Search titles" htmlFor={`${id}-search`}>
        <Input id={`${id}-search`} type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
      </Field>

      {reports.isPending ? (
        <Loading />
      ) : reports.error ? (
        <LoadError error={reports.error} />
      ) : shown.length === 0 ? (
        <p className="text-base text-muted-foreground">
          {reports.data.length === 0 ? 'No reports yet.' : 'No reports match.'}
        </p>
      ) : (
        <List label="Reports">
          {shown.map((report) => (
            <li key={report.id}>
              <Link
                to={`/admin/${report.id}`}
                className="flex flex-col gap-1.5 p-4 hover:bg-secondary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <span className="flex items-start justify-between gap-3">
                  <span className="text-base font-semibold break-words">{report.title}</span>
                  <Badge tone={STATUS_TONES[report.status]}>{STATUS_LABELS[report.status]}</Badge>
                </span>
                <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                  {TYPE_LABELS[report.type]}
                  {report.createdAt && ` · ${dateFormat.format(new Date(report.createdAt))}`}
                  {report.hasEmail && (
                    <>
                      {' · '}
                      <Mail className="size-4" aria-hidden />
                      <span>Has email</span>
                    </>
                  )}
                </span>
              </Link>
            </li>
          ))}
        </List>
      )}
    </Page>
  );
}
