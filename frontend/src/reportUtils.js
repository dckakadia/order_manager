/**
 * Pure filtering / summarising logic for the Report page.
 */

export const STAGES = [
  'Order Form Received',
  'Start Production',
  'Finish Production',
  'Order Ready For Dispatch',
  'Order Dispatched',
  'Delivered',
  'Cancelled'
];

export const STATUS_VIEWS = [
  { key: 'all', label: 'All' },
  { key: 'delivered', label: 'Delivered' },
  { key: 'pending', label: 'Pending' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'cancelled', label: 'Cancelled' }
];

export const DATE_FIELDS = [
  { key: 'ordered', label: 'Order date' },
  { key: 'delivered', label: 'Delivered date' },
  { key: 'committed', label: 'Committed delivery date' }
];

export const DATE_PRESETS = [
  { key: 'all', label: 'All time' },
  { key: 'today', label: 'Today' },
  { key: 'last7', label: 'Last 7 days' },
  { key: 'month', label: 'This month' },
  { key: 'lastMonth', label: 'Last month' },
  { key: 'fy', label: 'This financial year' },
  { key: 'custom', label: 'Custom range' }
];

export const SORTS = [
  { key: 'newest', label: 'Newest order first' },
  { key: 'oldest', label: 'Oldest order first' },
  { key: 'delivered', label: 'Recently delivered' },
  { key: 'due', label: 'Delivery due soonest' },
  { key: 'priceHigh', label: 'Highest price' },
  { key: 'priceLow', label: 'Lowest price' }
];

export const DEFAULT_FILTERS = {
  view: 'all',
  stage: '',
  search: '',
  customer: '',
  model: '',
  orderBy: '',
  dateField: 'ordered',
  preset: 'all',
  from: '',
  to: '',
  sort: 'newest'
};

// YYYY-MM-DD in the viewer's timezone
export const toDay = (value) => {
  if (!value) return '';
  const d = new Date(value);
  if (isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// When the order was marked Delivered. Falls back to the last update for old orders with no history.
export const deliveredAt = (order) => {
  if (order.status !== 'Delivered') return null;
  return order.statusHistory?.[0]?.timestamp || order.updatedAt;
};

export const isPending = (order) => !order.deletedAt && order.status !== 'Delivered' && order.status !== 'Cancelled';

export const isOverdue = (order, now = new Date()) => {
  const due = toDay(order.deliveryDate);
  return isPending(order) && !!due && due < toDay(now);
};

export const matchesView = (order, view, now) => {
  if (view === 'delivered') return order.status === 'Delivered';
  if (view === 'pending') return isPending(order);
  if (view === 'overdue') return isOverdue(order, now);
  if (view === 'cancelled') return order.status === 'Cancelled';
  return true;
};

export const presetRange = (preset, from, to, now = new Date()) => {
  const y = now.getFullYear();
  const m = now.getMonth();
  const today = toDay(now);
  switch (preset) {
    case 'today': return [today, today];
    case 'last7': return [toDay(new Date(y, m, now.getDate() - 6)), today];
    case 'month': return [toDay(new Date(y, m, 1)), toDay(new Date(y, m + 1, 0))];
    case 'lastMonth': return [toDay(new Date(y, m - 1, 1)), toDay(new Date(y, m, 0))];
    case 'fy': { // Indian financial year: 1 April – 31 March
      const start = m >= 3 ? y : y - 1;
      return [`${start}-04-01`, `${start + 1}-03-31`];
    }
    case 'custom': return [from, to];
    default: return ['', ''];
  }
};

const dateOf = (order, field) => {
  if (field === 'delivered') return deliveredAt(order);
  if (field === 'committed') return order.deliveryDate;
  return order.createdAt;
};

// Everything except the status view / stage, so the status tabs can show their own counts.
export const applyBaseFilters = (orders, filters, now = new Date()) => {
  const [from, to] = presetRange(filters.preset, filters.from, filters.to, now);
  const text = filters.search.trim().toLowerCase().replace(/^#/, '');

  return orders.filter(order => {
    if (filters.customer && order.customerName !== filters.customer) return false;
    if (filters.model && order.baseModel !== filters.model) return false;
    if (filters.orderBy && order.orderBy !== filters.orderBy) return false;
    if (from || to) {
      const day = toDay(dateOf(order, filters.dateField));
      if (!day || (from && day < from) || (to && day > to)) return false;
    }
    if (text) {
      const haystack = [order.id, order.customerName, order.phone, order.baseModel, order.variant, order.orderBy, order.notes]
        .filter(Boolean).join(' ').toLowerCase();
      if (!haystack.includes(text)) return false;
    }
    return true;
  });
};

const time = (value, missing) => (value ? new Date(value).getTime() : missing);

const COMPARATORS = {
  newest: (a, b) => time(b.createdAt, 0) - time(a.createdAt, 0),
  oldest: (a, b) => time(a.createdAt, 0) - time(b.createdAt, 0),
  delivered: (a, b) => time(deliveredAt(b), 0) - time(deliveredAt(a), 0),
  due: (a, b) => time(a.deliveryDate, Number.MAX_SAFE_INTEGER) - time(b.deliveryDate, Number.MAX_SAFE_INTEGER),
  priceHigh: (a, b) => (b.totalPrice || 0) - (a.totalPrice || 0),
  priceLow: (a, b) => (a.totalPrice || 0) - (b.totalPrice || 0)
};

export const filterOrders = (orders, filters, now = new Date()) =>
  applyBaseFilters(orders, filters, now)
    .filter(o => matchesView(o, filters.view, now) && (!filters.stage || o.status === filters.stage))
    .sort(COMPARATORS[filters.sort] || COMPARATORS.newest);

const sumValue = (orders) => orders.reduce((sum, o) => sum + (o.totalPrice || 0), 0);

// Cancelled and deleted orders never count towards money.
export const summarize = (orders, now = new Date()) => {
  const counted = orders.filter(o => !o.deletedAt && o.status !== 'Cancelled');
  const delivered = counted.filter(o => o.status === 'Delivered');
  const pending = counted.filter(isPending);
  const withDueDate = delivered.filter(o => o.deliveryDate);
  const onTime = withDueDate.filter(o => toDay(deliveredAt(o)) <= toDay(o.deliveryDate));

  return {
    count: counted.length,
    value: sumValue(counted),
    deliveredCount: delivered.length,
    deliveredValue: sumValue(delivered),
    pendingCount: pending.length,
    pendingValue: sumValue(pending),
    overdueCount: pending.filter(o => isOverdue(o, now)).length,
    onTimePercent: withDueDate.length ? Math.round((onTime.length / withDueDate.length) * 100) : null
  };
};

export const groupBy = (orders, field) => {
  const groups = new Map();
  for (const order of orders) {
    if (order.deletedAt || order.status === 'Cancelled') continue;
    const name = order[field] || 'Not set';
    const group = groups.get(name) || { name, count: 0, value: 0 };
    group.count += 1;
    group.value += order.totalPrice || 0;
    groups.set(name, group);
  }
  return [...groups.values()].sort((a, b) => b.value - a.value || b.count - a.count);
};

export const uniqueValues = (orders, field) =>
  [...new Set(orders.map(o => o[field]).filter(Boolean))].sort((a, b) => a.localeCompare(b));

export const mapLink = (order) => {
  const geo = order.attachments?.find(a => a.photoLat && a.photoLng);
  const lat = order.locationLat || geo?.photoLat;
  const lng = order.locationLng || geo?.photoLng;
  const address = order.customer?.shippingAddress;
  const checkIn = order.checkInTime || geo?.createdAt || null;
  if (lat && lng) return { checkIn, url: `https://maps.google.com/?q=${lat},${lng}`, label: 'Map (GPS)' };
  if (address) return { checkIn, url: `https://maps.google.com/?q=${encodeURIComponent(address)}`, label: 'Map (Address)' };
  return { checkIn, url: null, label: '' };
};

const csvCell = (value) => {
  let text = String(value ?? '');
  // Stop spreadsheet apps from running user-entered text as a formula
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
};

const dateTime = (value) => (value ? new Date(value).toLocaleString('en-IN') : '');

export const buildCsv = (orders) => {
  const headers = [
    'Order#', 'Date & Time', 'Customer', 'Phone', 'Model', 'Variant', 'Faucet Position', 'Side Panel',
    'Order By', 'Check-In Location', 'Check-In Time', 'Total Price', 'Committed Delivery Date',
    'Delivered Date & Time', 'Status', 'Notes'
  ];
  const rows = orders.map(o => {
    const { url, checkIn } = mapLink(o);
    return [
      o.id, dateTime(o.createdAt), o.customerName, o.phone, o.baseModel, o.variant, o.faucetPosition, o.sidePanel,
      o.orderBy, url, dateTime(checkIn), o.totalPrice || 0,
      o.deliveryDate ? new Date(o.deliveryDate).toLocaleDateString('en-IN') : '',
      dateTime(deliveredAt(o)), o.deletedAt ? `${o.status} (Deleted)` : o.status, o.notes
    ].map(csvCell).join(',');
  });
  // BOM so Excel reads ₹ and non-English names correctly
  return `\uFEFF${[headers.map(csvCell).join(','), ...rows].join('\r\n')}`;
};
