// recentServed is ordered newest first. A pair measures the pace of a busy queue.
const typicalDuration = (recentServed, defaultMinutes) => {
  const intervals = [];
  for (let i = 0; i + 1 < recentServed.length; i++) {
    const current = recentServed[i];
    const previousTime = new Date(recentServed[i + 1].updated_at).getTime();
    const minutes = (new Date(current.updated_at).getTime() - previousTime) / 60000;
    if (new Date(current.join_time).getTime() <= previousTime && minutes >= 1 && minutes <= 480) {
      intervals.push(minutes);
    }
  }

  if (intervals.length < 3) return defaultMinutes;
  intervals.sort((a, b) => a - b);
  const middle = Math.floor(intervals.length / 2);
  const median = intervals.length % 2 ? intervals[middle] : (intervals[middle - 1] + intervals[middle]) / 2;
  return Math.round(median);
};

const getTypicalDuration = async (run, queueId, defaultMinutes) => {
  const { rows } = await run(
    `SELECT join_time, updated_at FROM queue_entries
     WHERE queue_id = $1 AND status = 'served'
     ORDER BY updated_at DESC, id DESC LIMIT 21`,
    [queueId]
  );
  return typicalDuration(rows, defaultMinutes);
};

const estimateWait = (position, durationMinutes) => {
  if (!Number.isSafeInteger(position) || position < 1) {
    throw new RangeError("Position must be a positive whole num.");
  }
  if (!Number.isSafeInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 480) {
    throw new RangeError("Duration must be a whole number between 1 and 480 minutes.");
  }
  return (position - 1) * durationMinutes;
};

module.exports = { estimateWait, typicalDuration, getTypicalDuration };
