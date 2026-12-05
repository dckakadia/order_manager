const { PrismaClient } = require('@prisma/client');
const { redact } = require('../utils/auditUtils');
const prisma = new PrismaClient();

const buildWhere = ({ username, action, resource, status, from, to, search }) => {
  const where = {};
  if (username) where.username = username;
  if (action) where.action = action;
  if (resource) where.resource = resource;
  if (status) where.status = status;
  if (from || to) {
    where.createdAt = {};
    if (from) where.createdAt.gte = new Date(from);
    if (to) where.createdAt.lte = new Date(to);
  }
  if (search) {
    const contains = { contains: search, mode: 'insensitive' };
    where.OR = [{ username: contains }, { changes: contains }, { errorMsg: contains }];
    // Allows searching by record number, e.g. "42" or "#42"
    const id = Number(search.replace(/^#/, ''));
    if (Number.isInteger(id) && id > 0 && id <= 2147483647) where.OR.push({ resourceId: id });
  }
  return where;
};

const parseChanges = (raw) => {
  if (!raw) return null;
  try {
    // Redact on the way out too: rows written before redaction existed may hold PINs.
    return redact(JSON.parse(raw));
  } catch {
    return null;
  }
};

const getAuditLogs = async ({ page = 1, limit = 50, ...filters }) => {
  const where = buildWhere(filters);
  const [rows, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit,
      take: limit
    }),
    prisma.auditLog.count({ where })
  ]);

  // Older LOGIN rows were saved without a username; recover it from the user id.
  const missingIds = [...new Set(rows.filter(r => !r.username && r.action === 'LOGIN' && r.resourceId).map(r => r.resourceId))];
  const users = missingIds.length
    ? await prisma.user.findMany({ where: { id: { in: missingIds } }, select: { id: true, username: true } })
    : [];
  const nameById = new Map(users.map(u => [u.id, u.username]));

  const logs = rows.map(r => ({
    ...r,
    username: r.username || (r.action === 'LOGIN' ? nameById.get(r.resourceId) : null) || null,
    changes: parseChanges(r.changes)
  }));

  return { logs, total, page, limit, pages: Math.ceil(total / limit) };
};

const getFilterOptions = async () => {
  const distinct = async (field) => {
    const rows = await prisma.auditLog.findMany({ distinct: [field], select: { [field]: true }, orderBy: { [field]: 'asc' } });
    return rows.map(r => r[field]).filter(Boolean);
  };
  const [usernames, actions, resources] = await Promise.all([
    distinct('username'), distinct('action'), distinct('resource')
  ]);
  return { usernames, actions, resources };
};

module.exports = { getAuditLogs, getFilterOptions };
