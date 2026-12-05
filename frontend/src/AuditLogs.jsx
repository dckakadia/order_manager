import { useState, useEffect, useCallback } from 'react';
import { RefreshCw, ChevronLeft, ChevronRight, ChevronDown, ChevronUp } from 'lucide-react';
import config from './config';
import { apiFetch } from './apiUtils';

const PAGE_SIZE = 25;
const emptyFilters = { search: '', username: '', action: '', resource: '', status: '', from: '', to: '' };
const emptyOptions = { usernames: [], actions: [], resources: [] };

// UPDATE_ORDER_STATUS -> Update order status, shippingAddress -> Shipping address
const humanize = (text) => {
  const spaced = text.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

const formatValue = (value) => {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'object') return JSON.stringify(value);
  if (/^\d{4}-\d{2}-\d{2}T/.test(value)) return new Date(value).toLocaleDateString('en-IN', { dateStyle: 'medium' });
  return String(value);
};

const buildQuery = (filters, page) => {
  const params = new URLSearchParams({ page, limit: PAGE_SIZE });
  for (const [key, value] of Object.entries(filters)) {
    if (!value) continue;
    // Date inputs are calendar days in the viewer's timezone
    if (key === 'from') params.set(key, new Date(`${value}T00:00:00`).toISOString());
    else if (key === 'to') params.set(key, new Date(`${value}T23:59:59.999`).toISOString());
    else params.set(key, value);
  }
  return params.toString();
};

function LogDetails({ log }) {
  const { changed, ...info } = log.changes || {};
  const changes = Object.entries(changed || {});
  const rows = [
    ...Object.entries(info).map(([key, value]) => [humanize(key), formatValue(value)]),
    ...changes.map(([key, { from, to }]) => [humanize(key), `${formatValue(from)} → ${formatValue(to)}`]),
    ...(log.errorMsg ? [['Error', log.errorMsg]] : []),
    ['IP address', log.ipAddress || '—'],
    ['Device', log.userAgent || '—']
  ];

  return (
    <div style={{ marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border)', fontSize: '13px', display: 'grid', gap: '0.35rem' }}>
      {rows.map(([label, value]) => (
        <div key={label} style={{ overflowWrap: 'anywhere' }}>
          <strong>{label}:</strong> {value}
        </div>
      ))}
    </div>
  );
}

export default function AuditLogs() {
  const [filters, setFilters] = useState(emptyFilters);
  const [searchText, setSearchText] = useState('');
  const [options, setOptions] = useState(emptyOptions);
  const [logs, setLogs] = useState([]);
  const [pagination, setPagination] = useState({ total: 0, pages: 0 });
  const [page, setPage] = useState(1);
  const [expandedId, setExpandedId] = useState(null);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const updateFilter = useCallback((key, value) => {
    setFilters(prev => (prev[key] === value ? prev : { ...prev, [key]: value }));
    setPage(1);
  }, []);

  // Wait for a pause in typing before searching
  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchText.trim() !== filters.search) updateFilter('search', searchText.trim());
    }, 400);
    return () => clearTimeout(timer);
  }, [searchText, filters.search, updateFilter]);

  useEffect(() => {
    apiFetch(`${config.api.baseURL}/api/audit-logs/filters`).then(result => {
      if (result.ok) setOptions(result.data.data || emptyOptions);
    });
  }, [reloadKey]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setIsLoading(true);
      const result = await apiFetch(`${config.api.baseURL}/api/audit-logs?${buildQuery(filters, page)}`);
      if (cancelled) return; // a newer filter/page request has replaced this one
      if (result.ok) {
        setLogs(result.data.data || []);
        setPagination(result.data.pagination || { total: 0, pages: 0 });
        setError('');
      } else {
        setLogs([]);
        setPagination({ total: 0, pages: 0 });
        setError(result.error || 'Unable to load audit logs. Please try again.');
      }
      setIsLoading(false);
    };
    load();
    return () => { cancelled = true; };
  }, [filters, page, reloadKey]);

  const clearFilters = () => {
    setSearchText('');
    setFilters(emptyFilters);
    setPage(1);
  };

  const renderSelect = (key, label, values, format = (v) => v) => (
    <select className="form-control" aria-label={label} value={filters[key]} onChange={e => updateFilter(key, e.target.value)}>
      <option value="">{label}</option>
      {values.map(v => <option key={v} value={v}>{format(v)}</option>)}
    </select>
  );

  return (
    <div className="glass-card" style={{ minWidth: 0 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0.75rem', marginBottom: '0.75rem' }}>
        <input type="search" className="form-control" placeholder="Search name, order #…" aria-label="Search" maxLength={100} value={searchText} onChange={e => setSearchText(e.target.value)} />
        {renderSelect('username', 'All users', options.usernames)}
        {renderSelect('action', 'All actions', options.actions, humanize)}
        {renderSelect('resource', 'All types', options.resources)}
        {renderSelect('status', 'Any result', ['success', 'failure'], humanize)}
        <label className="form-label" style={{ margin: 0 }}>
          From
          <input type="date" className="form-control" value={filters.from} onChange={e => updateFilter('from', e.target.value)} />
        </label>
        <label className="form-label" style={{ margin: 0 }}>
          To
          <input type="date" className="form-control" value={filters.to} onChange={e => updateFilter('to', e.target.value)} />
        </label>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
        <span style={{ fontSize: '13px', color: 'var(--text-light)' }}>
          {isLoading ? 'Loading…' : `${pagination.total.toLocaleString('en-IN')} entries`}
        </span>
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <button type="button" className="btn btn-secondary" onClick={clearFilters}>Clear</button>
          <button type="button" className="btn btn-secondary" onClick={() => setReloadKey(k => k + 1)} disabled={isLoading}>
            <RefreshCw size={16} /> Refresh
          </button>
        </div>
      </div>

      {error && <div className="badge badge-start" style={{ display: 'block', marginBottom: '1rem', padding: '0.5rem' }}>{error}</div>}

      <div style={{ display: 'grid', gap: '0.5rem' }}>
        {logs.map(log => {
          const isOpen = expandedId === log.id;
          return (
            <div key={log.id} style={{ border: '1px solid var(--border)', borderRadius: '10px', padding: '0.75rem', background: 'white', textAlign: 'left', minWidth: 0 }}>
              <button
                type="button"
                onClick={() => setExpandedId(isOpen ? null : log.id)}
                aria-expanded={isOpen}
                style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', width: '100%', background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left', color: 'var(--text)', font: 'inherit' }}
              >
                <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                  <div style={{ fontWeight: 600, fontSize: '14px' }}>
                    {humanize(log.action)}
                    {log.resourceId ? ` · ${log.resource} #${log.resourceId}` : ''}
                  </div>
                  <div style={{ fontSize: '12px', color: 'var(--text-light)' }}>
                    {log.username || 'Unknown user'} · {new Date(log.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexShrink: 0 }}>
                  {log.status === 'failure' && <span className="badge badge-start">Failed</span>}
                  {isOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                </div>
              </button>
              {isOpen && <LogDetails log={log} />}
            </div>
          );
        })}
        {logs.length === 0 && !isLoading && !error && (
          <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-light)' }}>No audit entries found.</div>
        )}
      </div>

      {pagination.pages > 1 && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '1rem' }}>
          <button type="button" className="btn btn-secondary" onClick={() => setPage(p => p - 1)} disabled={page <= 1 || isLoading}>
            <ChevronLeft size={16} /> Newer
          </button>
          <span style={{ fontSize: '13px', color: 'var(--text-light)' }}>Page {page} of {pagination.pages}</span>
          <button type="button" className="btn btn-secondary" onClick={() => setPage(p => p + 1)} disabled={page >= pagination.pages || isLoading}>
            Older <ChevronRight size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
