const { query } = require("../../db/db");

const dayMs = 24 * 60 * 60 * 1000;

// filter dates are utc calendar days
const startOfDay = (date) => new Date(`${date}T00:00:00.000Z`);
const afterDay = (date) => new Date(startOfDay(date).getTime() + dayMs);

const appliedFilters = (filters) => ({
  from: filters.from ?? null,
  to: filters.to ?? null,
  serviceId: filters.serviceId ?? null,
});

// WHERE clause and params for a timestamp column and a service id column
const buildWhere = (filters, { timeColumn, serviceColumn }) => {
  const clauses = [];
  const params = [];
  const add = (condition, value) => {
    params.push(value);
    clauses.push(`${condition} $${params.length}`);
  };
  if (filters.from) add(`${timeColumn} >=`, startOfDay(filters.from).toISOString());
  if (filters.to) add(`${timeColumn} <`, afterDay(filters.to).toISOString());
  if (filters.serviceId) add(`${serviceColumn} =`, filters.serviceId);
  return { where: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "", params };
};

// names a to z, one person's rows together, newest first
const byNameThenNewest = (a, b) => {
  if (a.full_name !== b.full_name) {
    if (a.full_name === null) return 1;
    if (b.full_name === null) return -1;
    const byName = a.full_name.localeCompare(b.full_name);
    if (byName !== 0) return byName;
  }
  return a.user_id - b.user_id ||
    new Date(b.created_at) - new Date(a.created_at) ||
    b.id - a.id;
};

const toParticipationRow = (row) => ({
  userId: row.user_id,
  fullName: row.full_name,
  email: row.email,
  serviceId: row.service_id,
  serviceName: row.service_name,
  outcome: row.outcome,
  date: new Date(row.created_at).toISOString(),
});

// one row per queue_history row, with user's name and email
const getParticipationReport = async (filters = {}) => {
  const applied = appliedFilters(filters);
  const { where, params } = buildWhere(applied, { timeColumn: "h.created_at", serviceColumn: "h.service_id" });
  const { rows } = await query(
    `SELECT h.id, h.user_id, p.full_name, p.email, h.service_id, h.service_name, h.outcome, h.created_at
     FROM queue_history h
     LEFT JOIN user_profiles p ON p.user_id = h.user_id
     ${where}`,
    params
  );
  return {
    generatedAt: new Date().toISOString(),
    filters: applied,
    rows: [...rows].sort(byNameThenNewest).map(toParticipationRow),
  };
};

module.exports = { getParticipationReport };
