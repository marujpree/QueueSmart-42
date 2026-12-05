const { query } = require("../../db/db");
const { HttpError, badRequest } = require("../../utils/httpError");

const maxDbId = 2147483647;

const isBlank = (value) => value === undefined || value === null || value === "";

// a real calendar date in YYYY-MM-DD
const isCalendarDate = (value) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};

const serviceExists = async (id) =>
  Number.isSafeInteger(id) && id <= maxDbId &&
  (await query("SELECT 1 FROM services WHERE id = $1", [id])).rowCount > 0;

const parseFilters = async (params = {}) => {
  const filters = { from: null, to: null, serviceId: null };
  const fields = {};

  for (const key of ["from", "to"]) {
    const value = params[key];
    if (isBlank(value)) continue;
    if (isCalendarDate(value)) filters[key] = value;
    else fields[key] = "Use a real date in YYYY-MM-DD format.";
  }
  if (filters.from && filters.to && filters.from > filters.to) {
    fields.from = "Start date must be on or before the end date.";
  }

  const rawId = typeof params.serviceId === "number" ? String(params.serviceId) : params.serviceId;
  if (!isBlank(rawId)) {
    if (typeof rawId === "string" && /^[1-9]\d*$/.test(rawId)) filters.serviceId = Number(rawId);
    else fields.serviceId = "Service id must be a positive whole number.";
  }

  if (Object.keys(fields).length > 0) {
    throw badRequest("Check the report filters.", fields);
  }

  if (filters.serviceId !== null && !(await serviceExists(filters.serviceId))) {
    throw new HttpError(404, "Service not found.", { serviceId: "No service has that id." });
  }

  return filters;
};

module.exports = { parseFilters };
