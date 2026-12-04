const express = require("express");
const { requireAdmin } = require("../../middleware/currentUser");
const { parseFilters } = require("./reportValidation");
const { getParticipationReport } = require("./reportService");

const router = express.Router();

router.use(requireAdmin);

router.get("/participation", async (req, res) => {
  res.json(await getParticipationReport(await parseFilters(req.query)));
});

module.exports = router;
