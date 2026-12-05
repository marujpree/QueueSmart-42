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

// services with their queue status
const loadServices = async (serviceId) => {
  const { where, params } = buildWhere({ serviceId }, { serviceColumn: "s.id" });
  const { rows } = await query(
    `SELECT s.id, s.name, s.description, s.duration_minutes, s.priority, q.status AS queue_status
     FROM services s
     LEFT JOIN queues q ON q.service_id = s.id
     ${where}`,
    params
  );
  return rows.sort((a, b) => a.name.localeCompare(b.name));
};

const emptyTally = () => ({ joined: 0, served: 0, canceled: 0, waitMs: 0 });

const addEntry = (tally, row) => {
  tally.joined += 1;
  if (row.status === "served") {
    tally.served += 1;
    tally.waitMs += new Date(row.updated_at) - new Date(row.join_time);
  } else if (row.status === "canceled") {
    tally.canceled += 1;
  }
};

// average wait in minutes, 1 decimal
const avgWaitMinutes = (tally) => (tally.served ? Math.round(tally.waitMs / tally.served / 6000) / 10 : null);

const loadActivity = async (filters) => {
  const { where, params } = buildWhere(filters, { timeColumn: "e.join_time", serviceColumn: "q.service_id" });
  const { rows } = await query(
    `SELECT q.service_id, e.status, e.join_time, e.updated_at
     FROM queue_entries e
     JOIN queues q ON q.id = e.queue_id
     ${where}`,
    params
  );
  const activity = new Map();
  for (const row of rows) {
    if (!activity.has(row.service_id)) activity.set(row.service_id, emptyTally());
    addEntry(activity.get(row.service_id), row);
  }
  return activity;
};

// people waiting right now
const loadWaitingNow = async () => {
  const { rows } = await query(
    `SELECT q.service_id
     FROM queue_entries e
     JOIN queues q ON q.id = e.queue_id
     WHERE e.status = 'waiting'`
  );
  const waiting = new Map();
  for (const row of rows) waiting.set(row.service_id, (waiting.get(row.service_id) ?? 0) + 1);
  return waiting;
};

const loadServiceActivity = async (filters) => {
  const applied = appliedFilters(filters);
  const [services, activity, waiting] = await Promise.all([
    loadServices(applied.serviceId),
    loadActivity(applied),
    loadWaitingNow(),
  ]);
  const rows = services.map((service) => ({
    service,
    tally: activity.get(service.id) ?? emptyTally(),
    waitingNow: waiting.get(service.id) ?? 0,
  }));
  return { applied, rows };
};

const getServiceReport = async (filters = {}) => {
  const { applied, rows } = await loadServiceActivity(filters);
  return {
    generatedAt: new Date().toISOString(),
    filters: applied,
    rows: rows.map(({ service, tally, waitingNow }) => ({
      serviceId: service.id,
      name: service.name,
      description: service.description,
      durationMinutes: service.duration_minutes,
      priority: service.priority,
      queueStatus: service.queue_status,
      waitingNow,
      joined: tally.joined,
      served: tally.served,
      canceled: tally.canceled,
    })),
  };
};

const getStatsReport = async (filters = {}) => {
  const { applied, rows } = await loadServiceActivity(filters);
  const total = emptyTally();
  let waitingNow = 0;
  for (const { tally, waitingNow: waiting } of rows) {
    total.joined += tally.joined;
    total.served += tally.served;
    total.canceled += tally.canceled;
    total.waitMs += tally.waitMs;
    waitingNow += waiting;
  }
  return {
    generatedAt: new Date().toISOString(),
    filters: applied,
    totals: {
      joined: total.joined,
      served: total.served,
      canceled: total.canceled,
      waitingNow,
      avgWaitMinutes: avgWaitMinutes(total),
    },
    byService: rows.map(({ service, tally }) => ({
      serviceId: service.id,
      name: service.name,
      joined: tally.joined,
      served: tally.served,
      canceled: tally.canceled,
      avgWaitMinutes: avgWaitMinutes(tally),
    })),
  };
};

module.exports = { getParticipationReport, getServiceReport, getStatsReport };
