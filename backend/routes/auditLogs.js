const express = require('express');
const { query, validationResult } = require('express-validator');
const { authMiddleware, requireRole } = require('../middleware/authUtils');
const auditService = require('../services/auditService');

const router = express.Router();

// Read-only and hardcoded ADMIN-only, like user management — not delegable via page permissions.
router.get('/', authMiddleware, requireRole(['ADMIN']), [
  query('page').optional().isInt({ min: 1, max: 100000 }),
  query('limit').optional().isInt({ min: 1, max: 200 }),
  query('status').optional({ checkFalsy: true }).isIn(['success', 'failure']),
  query('from').optional({ checkFalsy: true }).isISO8601(),
  query('to').optional({ checkFalsy: true }).isISO8601(),
  query(['username', 'action', 'resource', 'search']).optional().isString().isLength({ max: 100 }),
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, errors: errors.array() });
  }
  try {
    const { username, action, resource, status, from, to, search } = req.query;
    const result = await auditService.getAuditLogs({
      page: parseInt(req.query.page) || 1,
      limit: parseInt(req.query.limit) || 50,
      username, action, resource, status, from, to,
      search: search?.trim()
    });
    res.json({
      success: true,
      data: result.logs,
      pagination: { total: result.total, page: result.page, limit: result.limit, pages: result.pages }
    });
  } catch (error) {
    console.error('Get audit logs error:', error);
    res.status(500).json({ success: false, error: 'An error occurred. Please try again.' });
  }
});

router.get('/filters', authMiddleware, requireRole(['ADMIN']), async (req, res) => {
  try {
    res.json({ success: true, data: await auditService.getFilterOptions() });
  } catch (error) {
    console.error('Get audit log filters error:', error);
    res.status(500).json({ success: false, error: 'An error occurred. Please try again.' });
  }
});

module.exports = router;
