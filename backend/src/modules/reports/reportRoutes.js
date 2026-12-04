const express = require("express");
const { requireAdmin } = require("../../middleware/currentUser");
const { parseFilters } = require("./reportValidation");
const { getParticipationReport, getServiceReport, getStatsReport } = require("./reportService");

const router = express.Router();

router.use(requireAdmin);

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
