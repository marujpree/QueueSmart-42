import { useCallback, useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import AdminShell from '../components/AdminShell';
import { useServices } from '../context/ServiceContext';
import { apiGet, apiDownload } from '../api';

const emptyFilters = { from: '', to: '', serviceId: '' };

// only send the filters the admin actually set
const toQueryString = (filters) => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== '') params.set(key, value);
  }
  const query = params.toString();
  return query ? `?${query}` : '';
};

const dash = (value) => (value === null || value === undefined || value === '' ? '—' : value);

const formatMoment = (iso) =>
  new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

// these mirror the CSV columns in reportRoutes.js so the page and the export agree
const statsColumns = [
  { key: 'name', header: 'Service' },
  { key: 'joined', header: 'Joined' },
  { key: 'served', header: 'Served' },
  { key: 'canceled', header: 'Canceled' },
  { key: 'avgWaitMinutes', header: 'Avg wait (min)' },
];

const serviceColumns = [
  { key: 'name', header: 'Service' },
  { key: 'description', header: 'Description' },
  { key: 'durationMinutes', header: 'Duration (min)' },
  { key: 'priority', header: 'Priority', pill: true },
  { key: 'queueStatus', header: 'Queue status', pill: true },
  { key: 'waitingNow', header: 'Waiting now' },
  { key: 'joined', header: 'Joined' },
  { key: 'served', header: 'Served' },
  { key: 'canceled', header: 'Canceled' },
];

const participationColumns = [
  { key: 'fullName', header: 'Full name' },
  { key: 'email', header: 'Email' },
  { key: 'userId', header: 'User ID' },
  { key: 'serviceName', header: 'Service' },
  { key: 'outcome', header: 'Outcome', pill: true },
  { key: 'date', header: 'Date', render: (row) => formatMoment(row.date) },
];

const cellContent = (column, row) => {
  if (column.render) return column.render(row);
  const value = row[column.key];
  if (column.pill && value) return <span className="qs-pill">{value}</span>;
  return dash(value);
};

function ReportTable({ label, columns, rows, empty }) {
  if (rows.length === 0) return <p className="qs-admin-empty">{empty}</p>;
  return (
    <div className="qs-admin-table-wrap" role="region" aria-label={label} tabIndex={0}>
      <table className="qs-table" aria-label={label}>
        <thead>
          <tr>
            {columns.map((column) => <th key={column.key} scope="col">{column.header}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {columns.map((column) => <td key={column.key}>{cellContent(column, row)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const columnShape = PropTypes.shape({
  key: PropTypes.string.isRequired,
  header: PropTypes.string.isRequired,
  render: PropTypes.func,
  pill: PropTypes.bool,
});

ReportTable.propTypes = {
  label: PropTypes.string.isRequired,
  columns: PropTypes.arrayOf(columnShape).isRequired,
  rows: PropTypes.arrayOf(PropTypes.object).isRequired,
  empty: PropTypes.string.isRequired,
};

function ReportSection({ id, title, note, onDownload, children }) {
  return (
    <section className="qs-card qs-pad" aria-labelledby={id}>
      <div className="qs-admin-toolbar">
        <div>
          <h2 id={id} className="qs-h2">{title}</h2>
          {note && <p className="qs-muted">{note}</p>}
        </div>
        <button type="button" onClick={onDownload} className="qs-btn qs-btn-small">
          Download CSV
        </button>
      </div>
      {children}
    </section>
  );
}

ReportSection.propTypes = {
  id: PropTypes.string.isRequired,
  title: PropTypes.string.isRequired,
  note: PropTypes.string,
  onDownload: PropTypes.func.isRequired,
  children: PropTypes.node,
};

export default function Reports() {
  const { services } = useServices();
  const [draft, setDraft] = useState(emptyFilters);
  const [applied, setApplied] = useState(emptyFilters);
  const [reports, setReports] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [downloadError, setDownloadError] = useState('');

  const load = useCallback(async (filters) => {
    const query = toQueryString(filters);
    setLoading(true);
    try {
      const [stats, serviceActivity, participation] = await Promise.all([
        apiGet(`/reports/stats${query}`),
        apiGet(`/reports/services${query}`),
        apiGet(`/reports/participation${query}`),
      ]);
      setReports({ stats, serviceActivity, participation });
      setError('');
    } catch (err) {
      setReports(null);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(applied); }, [applied, load]);

  const download = async (name) => {
    try {
      await apiDownload(`/reports/${name}.csv${toQueryString(applied)}`, `queuesmart-${name}.csv`);
      setDownloadError('');
    } catch (err) {
      setDownloadError(err.message);
    }
  };

  const updateDraft = (key) => (e) => setDraft({ ...draft, [key]: e.target.value });
  const applyFilters = (e) => { e.preventDefault(); setApplied(draft); };
  const clearFilters = () => { setDraft(emptyFilters); setApplied(emptyFilters); };

  // the CSV appends an "All services" totals row, so the table shows it too
  const statsRows = reports
    ? [...reports.stats.byService, { name: 'All services', ...reports.stats.totals }]
    : [];

  const totals = reports?.stats.totals;

  return (
    <AdminShell
      title="Reports"
      subtitle="Queue usage statistics, service activity, and customer participation history."
    >
      <section className="qs-card qs-pad" aria-labelledby="filters-heading">
        <h2 id="filters-heading" className="qs-h2">Filters</h2>
        <form className="qs-admin-toolbar" onSubmit={applyFilters}>
          <div className="qs-admin-selector">
            <label htmlFor="from" className="qs-label">From</label>
            <input id="from" type="date" value={draft.from} onChange={updateDraft('from')} className="qs-select" />
          </div>
          <div className="qs-admin-selector">
            <label htmlFor="to" className="qs-label">To</label>
            <input id="to" type="date" value={draft.to} onChange={updateDraft('to')} className="qs-select" />
          </div>
          <div className="qs-admin-selector">
            <label htmlFor="serviceId" className="qs-label">Service</label>
            <select id="serviceId" value={draft.serviceId} onChange={updateDraft('serviceId')} className="qs-select">
              <option value="">All services</option>
              {services.map((service) => (
                <option key={service.id} value={service.id}>{service.name}</option>
              ))}
            </select>
          </div>
          <button type="submit" className="qs-btn">Apply filters</button>
          <button type="button" onClick={clearFilters} className="qs-btn qs-btn-ghost">Clear</button>
        </form>
        {error && <p className="qs-muted">Something went wrong: {error}</p>}
        {downloadError && <p className="qs-muted">Download failed: {downloadError}</p>}
        {reports && (
          <p className="qs-muted" aria-live="polite">
            Generated {formatMoment(reports.stats.generatedAt)}
          </p>
        )}
      </section>

      {loading && <p className="qs-muted" aria-live="polite">Loading reports...</p>}

      {reports && (
        <>
          <ReportSection
            id="stats-heading"
            title="Queue usage statistics"
            note={`${totals.joined} joined · ${totals.served} served · ${totals.canceled} canceled · ${totals.waitingNow} waiting now · average wait ${dash(totals.avgWaitMinutes)} min`}
            onDownload={() => download('stats')}
          >
            <ReportTable
              label="Queue usage statistics"
              columns={statsColumns}
              rows={statsRows}
              empty="No queue activity matches these filters."
            />
          </ReportSection>

          <ReportSection
            id="services-heading"
            title="Service details and queue activity"
            note={`${reports.serviceActivity.rows.length} service(s)`}
            onDownload={() => download('services')}
          >
            <ReportTable
              label="Service details and queue activity"
              columns={serviceColumns}
              rows={reports.serviceActivity.rows}
              empty="No services match these filters."
            />
          </ReportSection>

          <ReportSection
            id="participation-heading"
            title="Customer queue participation history"
            note={`${reports.participation.rows.length} visit(s)`}
            onDownload={() => download('participation')}
          >
            <ReportTable
              label="Customer queue participation history"
              columns={participationColumns}
              rows={reports.participation.rows}
              empty="No queue history matches these filters."
            />
          </ReportSection>
        </>
      )}
    </AdminShell>
  );
}
