import { useState, useEffect, useContext, useCallback, useMemo } from 'react';
import { Printer, History, X, IndianRupee, Clock, CheckCircle, AlertTriangle, SlidersHorizontal, Download, RefreshCw } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { SocketContext } from './App';
import config from './config';
import { apiFetch } from './apiUtils';
import { STORAGE_KEYS } from './constants';
import {
  STAGES, STATUS_VIEWS, DATE_FIELDS, DATE_PRESETS, SORTS, DEFAULT_FILTERS,
  toDay, deliveredAt, isOverdue, matchesView, presetRange, applyBaseFilters,
  filterOrders, summarize, groupBy, uniqueValues, mapLink, buildCsv
} from './reportUtils';
import './Report.css';

const SHOW_STEP = 100;

const BREAKDOWNS = [
  { key: 'baseModel', label: 'By model', filter: 'model' },
  { key: 'customerName', label: 'By customer', filter: 'customer' },
  { key: 'orderBy', label: 'By salesperson', filter: 'orderBy' }
];

const BADGES = {
  'Order Form Received': 'badge-received',
  'Start Production': 'badge-start',
  'Finish Production': 'badge-finish',
  'Order Ready For Dispatch': 'badge-ready',
  'Order Dispatched': 'badge-dispatched',
  'Delivered': 'badge-delivered',
  'Cancelled': 'badge-cancelled'
};

const money = (value) => `₹${(value || 0).toLocaleString('en-IN')}`;
const plural = (count) => `${count} ${count === 1 ? 'order' : 'orders'}`;
const date = (value) => (value ? new Date(value).toLocaleDateString('en-IN', { dateStyle: 'medium' }) : '-');
const dateTime = (value) => (value ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '-');

const fetchAllOrders = async (includeDeleted) => {
  const all = [];
  let page = 1;
  let pages;
  do {
    const result = await apiFetch(`${config.api.baseURL}/api/orders?limit=1000&page=${page}${includeDeleted ? '&includeDeleted=true' : ''}`);
    if (!result.ok) throw new Error(result.error);
    all.push(...(result.data.data || []));
    pages = result.data.pagination?.pages || 1;
    page += 1;
  } while (page <= pages);
  return all;
};

function StatusBadge({ order }) {
  return (
    <span className={`badge ${BADGES[order.status] || ''}`}>
      {order.status}{order.deletedAt ? ' (Deleted)' : ''}
    </span>
  );
}

function StatCard({ icon: Icon, color, label, value, note }) {
  return (
    <div className="glass-card stat-card">
      <div className="stat-card-icon" style={{ background: `${color}1a`, color }}>
        <Icon size={24} />
      </div>
      <div className="stat-card-text">
        <p className="stat-card-label">{label}</p>
        <h3 className="stat-card-value">{value}</h3>
        <p className="report-muted">{note}</p>
      </div>
    </div>
  );
}

function TimelineModal({ orderId, onClose }) {
  const [history, setHistory] = useState(null); // null while loading

  useEffect(() => {
    apiFetch(`${config.api.baseURL}/api/orders/${orderId}/history`)
      .then(result => setHistory(result.ok ? result.data.data || [] : []));
  }, [orderId]);

  return (
    <div className="no-print" onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 1000, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '16px' }}>
      <div className="glass-card" onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: '500px', maxHeight: '90vh', overflowY: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
          <h3 style={{ margin: 0 }}>Timeline: Order #{orderId}</h3>
          <button onClick={onClose} aria-label="Close" style={{ background: 'none', border: 'none', cursor: 'pointer' }}><X size={24} /></button>
        </div>
        {history === null ? (
          <p className="report-muted">Loading timeline…</p>
        ) : history.length === 0 ? (
          <p className="report-muted">No history found.</p>
        ) : (
          history.map(item => (
            <div key={item.id} style={{ borderLeft: '3px solid var(--secondary)', paddingLeft: '0.75rem', marginBottom: '1rem', textAlign: 'left' }}>
              <div className="report-muted">{dateTime(item.timestamp)}</div>
              <div style={{ fontWeight: 500 }}>
                {item.previousStatus ? `${item.previousStatus} → ${item.newStatus}` : `Created: ${item.newStatus}`}
              </div>
              <div className="report-muted">By: {item.user?.username || 'System/Unknown'}</div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export default function Report() {
  const [orders, setOrders] = useState([]);
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [showFilters, setShowFilters] = useState(false);
  const [showDeleted, setShowDeleted] = useState(false);
  const [breakdown, setBreakdown] = useState(BREAKDOWNS[0]);
  const [visible, setVisible] = useState(SHOW_STEP);
  const [historyOrderId, setHistoryOrderId] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isPrinting, setIsPrinting] = useState(false);
  const [error, setError] = useState('');
  const socket = useContext(SocketContext);

  const isAdmin = localStorage.getItem(STORAGE_KEYS.USER_ROLE) === 'ADMIN';
  const isNative = Capacitor.isNativePlatform();

  const loadOrders = useCallback(async () => {
    try {
      setOrders(await fetchAllOrders(showDeleted));
      setError('');
    } catch (err) {
      console.error('Load report orders error:', err);
      setError('Unable to load orders. Please try again.');
    } finally {
      setIsLoading(false);
    }
  }, [showDeleted]);

  useEffect(() => {
    const run = async () => { await loadOrders(); };
    run();
  }, [loadOrders]);

  // Reload on any order change — socket payloads don't carry photos or delivery history
  useEffect(() => {
    if (!socket) return;
    const events = ['new_order', 'order_status_updated', 'order_deleted', 'bulk_orders_imported', 'full_backup_restored'];
    events.forEach(event => socket.on(event, loadOrders));
    return () => events.forEach(event => socket.off(event, loadOrders));
  }, [socket, loadOrders]);

  const update = (changes) => {
    setFilters(prev => ({ ...prev, ...changes }));
    setVisible(SHOW_STEP);
  };

  // A printout must include every matching order, not just the ones shown on screen
  useEffect(() => {
    if (!isPrinting) return;
    window.print();
    const done = setTimeout(() => setIsPrinting(false), 0);
    return () => clearTimeout(done);
  }, [isPrinting]);

  const baseOrders = useMemo(() => applyBaseFilters(orders, filters), [orders, filters]);
  const results = useMemo(() => filterOrders(orders, filters), [orders, filters]);
  const stats = useMemo(() => summarize(results), [results]);
  const groups = useMemo(() => groupBy(results, breakdown.key), [results, breakdown]);
  const options = useMemo(() => ({
    customer: uniqueValues(orders, 'customerName'),
    model: uniqueValues(orders, 'baseModel'),
    orderBy: uniqueValues(orders, 'orderBy')
  }), [orders]);

  const shown = isPrinting ? results : results.slice(0, visible);
  const [rangeFrom, rangeTo] = presetRange(filters.preset, filters.from, filters.to);
  const activeFilterCount = ['stage', 'customer', 'model', 'orderBy'].filter(k => filters[k]).length + (filters.preset !== 'all' ? 1 : 0);
  const isFiltered = activeFilterCount > 0 || filters.view !== 'all' || filters.search !== '';

  const dateFieldLabel = DATE_FIELDS.find(f => f.key === filters.dateField).label;
  const filterSummary = [
    STATUS_VIEWS.find(v => v.key === filters.view).label + ' orders',
    filters.stage,
    filters.customer,
    filters.model,
    filters.orderBy && `by ${filters.orderBy}`,
    (rangeFrom || rangeTo) && `${dateFieldLabel}: ${rangeFrom ? date(`${rangeFrom}T00:00:00`) : 'start'} to ${rangeTo ? date(`${rangeTo}T00:00:00`) : 'today'}`,
    filters.search && `search "${filters.search}"`
  ].filter(Boolean).join(' · ');

  const selectView = (view) => {
    const changes = { view, stage: '' };
    if (view === 'delivered') {
      changes.sort = 'delivered';
    } else {
      // Only delivered orders have a delivered date, so don't leave other views filtered by it
      if (filters.dateField === 'delivered') changes.dateField = 'ordered';
      changes.sort = view === 'overdue' ? 'due' : 'newest';
    }
    update(changes);
  };

  const exportCsv = async () => {
    const fileName = `orders_${filters.view}_${toDay(new Date())}.csv`;
    const csv = buildCsv(results);
    try {
      if (isNative) {
        // Browser-style downloads don't work inside the Android app, so share the file instead
        const file = await Filesystem.writeFile({ path: fileName, data: csv, directory: Directory.Cache, encoding: Encoding.UTF8 });
        await Share.share({ title: fileName, url: file.uri, dialogTitle: 'Share report' });
        return;
      }
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      if (/cancel/i.test(err?.message || '')) return; // user closed the share sheet
      console.error('Export error:', err);
      setError('Could not export the report.');
    }
  };

  const select = (key, label, choices) => (
    <label className="form-label">
      {label}
      <select className="form-control" value={filters[key]} onChange={e => update({ [key]: e.target.value })}>
        {choices.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
    </label>
  );

  const withAll = (text, values) => [['', text], ...values.map(v => [v, v])];
  const pairs = (list) => list.map(item => [item.key, item.label]);

  return (
    <div className="grid-1" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: '1rem' }}>

      {/* Filters */}
      <div className="glass-card no-print" style={{ minWidth: 0 }}>
        <div className="report-tabs" role="group" aria-label="Order status">
          {STATUS_VIEWS.map(view => (
            <button key={view.key} type="button" aria-pressed={filters.view === view.key} className={`report-tab ${filters.view === view.key ? 'active' : ''}`} onClick={() => selectView(view.key)}>
              {view.label}
              <span className="report-tab-count">{baseOrders.filter(o => matchesView(o, view.key)).length}</span>
            </button>
          ))}
        </div>

        <div className="report-filter-grid">
          <input type="search" className="form-control" aria-label="Search" placeholder="Search name, order #, phone…" value={filters.search} onChange={e => update({ search: e.target.value })} />
        </div>

        <div className="report-filter-grid">
          {select('preset', 'Period', pairs(DATE_PRESETS))}
          {select('dateField', 'Period applies to', pairs(DATE_FIELDS))}
          {filters.preset === 'custom' && ['from', 'to'].map(key => (
            <label key={key} className="form-label">
              {key === 'from' ? 'From' : 'To'}
              <input type="date" className="form-control" value={filters[key]} onChange={e => update({ [key]: e.target.value })} />
            </label>
          ))}
        </div>

        {showFilters && (
          <div className="report-filter-grid">
            {select('stage', 'Exact stage', withAll('Any stage', STAGES))}
            {select('customer', 'Customer', withAll('All customers', options.customer))}
            {select('model', 'Model', withAll('All models', options.model))}
            {select('orderBy', 'Order by', withAll('Everyone', options.orderBy))}
            {select('sort', 'Sort', pairs(SORTS))}
          </div>
        )}

        <div className="report-actions" style={{ marginTop: '0.75rem' }}>
          <button type="button" className="btn btn-secondary" aria-expanded={showFilters} onClick={() => setShowFilters(s => !s)}>
            <SlidersHorizontal size={16} /> {showFilters ? 'Fewer filters' : 'More filters'}{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
          </button>
          {isFiltered && (
            <button type="button" className="btn btn-secondary" onClick={() => update(DEFAULT_FILTERS)}>
              <X size={16} /> Clear
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={loadOrders}>
            <RefreshCw size={16} /> Refresh
          </button>
          <button type="button" className="btn btn-success" onClick={exportCsv} disabled={results.length === 0}>
            <Download size={16} /> Excel / CSV
          </button>
          {!isNative && (
            <button type="button" className="btn btn-secondary" onClick={() => setIsPrinting(true)} disabled={results.length === 0}>
              <Printer size={16} /> Print / PDF
            </button>
          )}
          {isAdmin && (
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.875rem', cursor: 'pointer', minHeight: '44px' }}>
              <input type="checkbox" checked={showDeleted} onChange={e => setShowDeleted(e.target.checked)} />
              Show deleted
            </label>
          )}
        </div>
      </div>

      {error && <div className="badge badge-cancelled no-print" style={{ display: 'block', padding: '0.75rem' }}>{error}</div>}

      {/* Summary of the filtered orders */}
      <div className="stat-cards-grid no-print">
        <StatCard icon={IndianRupee} color="#3b82f6" label="Order value" value={money(stats.value)} note={plural(stats.count)} />
        <StatCard icon={CheckCircle} color="#10b981" label="Delivered" value={money(stats.deliveredValue)} note={`${plural(stats.deliveredCount)}${stats.onTimePercent === null ? '' : ` · ${stats.onTimePercent}% on time`}`} />
        <StatCard icon={Clock} color="#f59e0b" label="Pending" value={money(stats.pendingValue)} note={plural(stats.pendingCount)} />
        <StatCard icon={AlertTriangle} color="#ef4444" label="Overdue" value={stats.overdueCount} note="past delivery date" />
      </div>

      {/* Breakdown */}
      {groups.length > 0 && (
        <div className="glass-card no-print" style={{ minWidth: 0 }}>
          <div className="report-tabs" role="group" aria-label="Breakdown" style={{ marginBottom: '0.75rem' }}>
            {BREAKDOWNS.map(b => (
              <button key={b.key} type="button" aria-pressed={breakdown.key === b.key} className={`report-tab ${breakdown.key === b.key ? 'active' : ''}`} onClick={() => setBreakdown(b)}>
                {b.label}
              </button>
            ))}
          </div>
          <div className="report-breakdown">
            {groups.slice(0, 5).map(group => (
              <button
                key={group.name}
                type="button"
                className="report-bar-row"
                disabled={group.name === 'Not set'}
                onClick={() => update({ [breakdown.filter]: filters[breakdown.filter] === group.name ? '' : group.name })}
              >
                <div className="report-bar-head">
                  <span>{group.name}</span>
                  <span><strong>{money(group.value)}</strong> <span className="report-muted">· {group.count}</span></span>
                </div>
                <div className="report-bar-track">
                  <div className="report-bar-fill" style={{ width: `${groups[0].value ? (group.value / groups[0].value) * 100 : 0}%` }} />
                </div>
              </button>
            ))}
          </div>
          {groups.length > 5 && <p className="report-muted" style={{ marginTop: '0.5rem' }}>Top 5 of {groups.length}. Tap a row to filter by it.</p>}
        </div>
      )}

      {/* Orders */}
      <div className="glass-card accountant-print-section" style={{ minWidth: 0 }}>
        <h2 className="no-print" style={{ marginBottom: '0.25rem' }}>Orders ({results.length})</h2>
        <p className="report-muted no-print" style={{ marginBottom: '1rem' }}>{filterSummary}</p>

        <div className="print-only-header" style={{ display: 'none', textAlign: 'center' }}>
          Mivox Spas - Order Report
          <div style={{ fontSize: '12px', fontWeight: 'normal' }}>{filterSummary} · {results.length} orders</div>
        </div>

        {isLoading ? (
          <p className="report-muted">Loading orders…</p>
        ) : results.length === 0 ? (
          <p className="report-muted">No orders match these filters.</p>
        ) : (
          <>
            <div className="report-cards">
              {shown.map(order => {
                const location = mapLink(order);
                return (
                  <div className="report-card" key={order.id}>
                    <div className="report-card-row">
                      <strong>#{order.id} · {order.customerName}</strong>
                      <strong>{money(order.totalPrice)}</strong>
                    </div>
                    <div>{[order.baseModel, order.variant].filter(Boolean).join(' · ')}</div>
                    <div className="report-muted">Ordered {date(order.createdAt)}{order.orderBy ? ` by ${order.orderBy}` : ''}</div>
                    {order.status === 'Delivered' ? (
                      <div className="report-muted">Delivered {dateTime(deliveredAt(order))}</div>
                    ) : order.deliveryDate && (
                      <div className={isOverdue(order) ? 'report-overdue' : 'report-muted'}>Due {date(order.deliveryDate)}{isOverdue(order) ? ' (overdue)' : ''}</div>
                    )}
                    <div className="report-card-row" style={{ alignItems: 'center', marginTop: '0.5rem' }}>
                      <StatusBadge order={order} />
                      <div className="report-actions">
                        {location.url && <a href={location.url} target="_blank" rel="noopener noreferrer">Map</a>}
                        <button type="button" className="btn btn-secondary" onClick={() => setHistoryOrderId(order.id)}>
                          <History size={16} /> Timeline
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="report-total">
              <span>Total (excl. cancelled)</span>
              <span>{money(stats.value)}</span>
            </div>

            <div className="report-table-view">
              <div className="table-container accountant-table-wrapper">
                <table className="accountant-table">
                  <thead>
                    <tr>
                      <th>Order #</th>
                      <th>Order Date & Time</th>
                      <th>Customer Name</th>
                      <th>Model Name</th>
                      <th>Variant</th>
                      <th>Faucet Position</th>
                      <th>Side Panel</th>
                      <th>Order By</th>
                      <th>Check-In</th>
                      <th>Total Price (₹)</th>
                      <th>Committed Delivery Date</th>
                      <th>Actual Delivered Date & Time</th>
                      <th>Status</th>
                      <th className="no-print">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map(order => {
                      const location = mapLink(order);
                      return (
                        <tr key={order.id}>
                          <td>#{order.id}</td>
                          <td>{dateTime(order.createdAt)}</td>
                          <td>{order.customerName}</td>
                          <td>{order.baseModel}</td>
                          <td>{order.variant || '-'}</td>
                          <td>{order.faucetPosition || '-'}</td>
                          <td>{order.sidePanel || '-'}</td>
                          <td>{order.orderBy || '-'}</td>
                          <td style={{ fontSize: '11px' }}>
                            {location.checkIn && <div>{dateTime(location.checkIn)}</div>}
                            {location.url ? <a href={location.url} target="_blank" rel="noopener noreferrer">{location.label}</a> : '-'}
                          </td>
                          <td style={{ fontWeight: 500 }}>{money(order.totalPrice)}</td>
                          <td className={isOverdue(order) ? 'report-overdue' : ''}>{date(order.deliveryDate)}</td>
                          <td>{dateTime(deliveredAt(order))}</td>
                          <td><StatusBadge order={order} /></td>
                          <td className="no-print">
                            <button type="button" className="btn btn-secondary" aria-label={`Timeline for order ${order.id}`} onClick={() => setHistoryOrderId(order.id)} style={{ padding: '0.4rem' }}>
                              <History size={16} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr style={{ fontWeight: 'bold' }}>
                      <td colSpan="9" style={{ textAlign: 'right' }}>Grand Total (excl. cancelled):</td>
                      <td>{money(stats.value)}</td>
                      <td colSpan="3"></td>
                      <td className="no-print"></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {results.length > shown.length && (
              <button type="button" className="btn btn-secondary no-print" style={{ width: '100%', marginTop: '1rem' }} onClick={() => setVisible(v => v + SHOW_STEP)}>
                Show more ({results.length - shown.length} left)
              </button>
            )}
          </>
        )}
      </div>

      {historyOrderId && <TimelineModal orderId={historyOrderId} onClose={() => setHistoryOrderId(null)} />}
    </div>
  );
}
