'use client';

import { sessionEnded } from './session-expiry';
import { useState, type FormEvent } from 'react';
import type { UsageSummary } from './lib/usage';

const routes: Record<string, string> = {
  attendance: '/api/portal?action=report',
  hours: '/api/hours?action=export&team=true',
  usage: '/api/portal?action=usage&format=csv',
};

export function Reports({ today, canSeeUsage }: { today: string; canSeeUsage: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [usage, setUsage] = useState<UsageSummary | null>(null);

  async function download(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const start = String(values.get('start'));
    const end = String(values.get('end'));
    const kind =
      (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') || 'attendance';
    const query = new URLSearchParams({ start, end });
    setBusy(true);
    setError('');
    try {
      if (kind === 'usageView') {
        const response = await fetch('/api/portal?action=usage&' + query);
        sessionEnded(response.status);
        const data = (await response.json().catch(() => null)) as {
          summary?: UsageSummary;
          error?: string;
        } | null;
        if (!response.ok || !data?.summary)
          throw new Error(data?.error || 'Unable to load usage for these dates.');
        setUsage(data.summary);
        return;
      }
      const response = await fetch(routes[kind] + '&' + query);
      sessionEnded(response.status);
      if (!response.ok) {
        const problem = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(problem?.error || 'Unable to download this report.');
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `hmf-${kind}-${start}-to-${end}.csv`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (problem) {
      setError((problem as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <div className="page-heading">
        <h1>Reports</h1>
      </div>
      <form className="leave-form" onSubmit={download} aria-busy={busy}>
        <div className="form-grid">
          <label>
            Start date
            <input type="date" name="start" defaultValue={today.slice(0, 7) + '-01'} required />
          </label>
          <label>
            End date
            <input type="date" name="end" defaultValue={today} required />
          </label>
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="leave-actions">
          <button className="primary" value="attendance" disabled={busy}>
            Download attendance CSV
          </button>
          <button className="secondary" value="hours" disabled={busy}>
            Download hours CSV
          </button>
          {canSeeUsage && (
            <>
              <button className="secondary" value="usageView" disabled={busy}>
                Show app usage
              </button>
              <button className="secondary" value="usage" disabled={busy}>
                Download usage CSV
              </button>
            </>
          )}
        </div>
        <p className="muted">
          <small>
            Choose up to 62 days. The attendance report includes submitted records and omits private
            notes.
          </small>
        </p>
      </form>
      {canSeeUsage && usage && <UsagePanel usage={usage} />}
    </section>
  );
}

function UsagePanel({ usage: u }: { usage: UsageSummary }) {
  const stats: [string, string | number][] = [
    ['People who used the app', `${u.usedApp} of ${u.staff} (${u.adoptionPercent}%)`],
    ['Average active people per weekday', u.averageActivePerWeekday],
    [
      'Busiest day',
      u.busiestDay ? `${u.busiestDay.date} (${u.busiestDay.activePeople} people)` : '—',
    ],
    ['Sign-ins', `${u.signIns} by ${u.peopleSignedIn} people`],
    [
      'Attendance submissions',
      `${u.attendanceSubmissions} by ${u.peopleSubmittingAttendance} people (${u.attendanceBySelf} by the employee)`,
    ],
    [
      'Check-ins',
      `${u.checkIns} by ${u.peopleCheckingIn} people (${u.completedCheckIns} checked out)`,
    ],
    [
      'Leave requests',
      `${u.leaveRequests} (${u.leaveDecided} decided` +
        (u.medianLeaveDecisionHours === null
          ? ')'
          : u.medianLeaveDecisionHours < 1
            ? ', usually decided within an hour)'
            : `, median ${u.medianLeaveDecisionHours} h to decide)`),
    ],
    ['Time corrections', `${u.corrections} (${u.correctionsDecided} decided)`],
  ];
  return (
    <section className="leave-form usage-panel" aria-labelledby="usage-heading">
      <h2 id="usage-heading">
        App usage, {u.start} to {u.end}
      </h2>
      <dl className="usage-stats">
        {stats.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p className="muted">
        <small>
          Counts only, for staff in your access. No names are shown. “Used the app” means signed in,
          submitted attendance, checked in, requested leave or asked for a time correction. Days are
          each person’s local date.
        </small>
      </p>
    </section>
  );
}
