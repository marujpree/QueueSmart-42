const express = require("express");
const { requireAdmin } = require("../../middleware/currentUser");
const { toCsv } = require("../../utils/csv");
const { parseFilters } = require("./reportValidation");
const { getParticipationReport, getServiceReport, getStatsReport } = require("./reportService");

const router = express.Router();

router.use(requireAdmin);

const participationColumns = [
  { key: "fullName", header: "Full name" },
  { key: "email", header: "Email" },
  { key: "userId", header: "User ID" },
  { key: "serviceName", header: "Service" },
  { key: "outcome", header: "Outcome" },
  { key: "date", header: "Date (UTC)" },
];

const serviceColumns = [
  { key: "name", header: "Service" },
  { key: "description", header: "Description" },
  { key: "durationMinutes", header: "Duration (min)" },
  { key: "priority", header: "Priority" },
  { key: "queueStatus", header: "Queue status" },
  { key: "waitingNow", header: "Waiting now" },
  { key: "joined", header: "Joined" },
  { key: "served", header: "Served" },
  { key: "canceled", header: "Canceled" },
];

const statsColumns = [
  { key: "name", header: "Service" },
  { key: "joined", header: "Joined" },
  { key: "served", header: "Served" },
  { key: "canceled", header: "Canceled" },
  { key: "avgWaitMinutes", header: "Avg wait (min)" },
];

const sendCsv = (res, name, report, columns, rows) => {
  res.set("Content-Type", "text/csv; charset=utf-8");
  res.set("Content-Disposition", `attachment; filename="queuesmart-${name}-${report.generatedAt.slice(0, 10)}.csv"`);
  res.send(`﻿${toCsv(columns, rows)}`);
};

// csv routes first so nothing else can match .csv paths
router.get("/participation.csv", async (req, res) => {
  const report = await getParticipationReport(await parseFilters(req.query));
  sendCsv(res, "participation", report, participationColumns, report.rows);
});

router.get("/services.csv", async (req, res) => {
  const report = await getServiceReport(await parseFilters(req.query));
  sendCsv(res, "services", report, serviceColumns, report.rows);
});

router.get("/stats.csv", async (req, res) => {
  const report = await getStatsReport(await parseFilters(req.query));
  const totalsRow = { name: "All services", ...report.totals };
  sendCsv(res, "stats", report, statsColumns, [...report.byService, totalsRow]);
});

router.get("/participation", async (req, res) => {
  res.json(await getParticipationReport(await parseFilters(req.query)));
});

router.get("/services", async (req, res) => {
  res.json(await getServiceReport(await parseFilters(req.query)));
});

router.get("/stats", async (req, res) => {
  res.json(await getStatsReport(await parseFilters(req.query)));
});

module.exports = router;
