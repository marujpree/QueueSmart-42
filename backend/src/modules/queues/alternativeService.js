const { listServices, getService } = require("../services/service");
const { getQueueSummary } = require("./queueService");

// a switch has to save at least this long to be worth suggesting
const minMinutesSaved = 10;

// the open service in the same category with the shortest wait, or null
const getShorterAlternative = async (serviceId) => {
  const service = await getService(serviceId);
  const category = service.category.toLowerCase();
  if (!category) return null;

  const others = (await listServices()).filter(
    (other) => other.id !== service.id && other.isOpen && other.category.toLowerCase() === category
  );
  if (others.length === 0) return null;

  const { estimatedWaitMinutes: currentWait } = await getQueueSummary(service.id);
  const options = await Promise.all(others.map(async (other) => {
    const { estimatedWaitMinutes: waitMinutes } = await getQueueSummary(other.id);
    return { serviceId: other.id, name: other.name, waitMinutes, minutesSaved: currentWait - waitMinutes };
  }));

  const [best] = options.sort((a, b) => a.waitMinutes - b.waitMinutes || a.serviceId - b.serviceId);
  return best.minutesSaved >= minMinutesSaved ? best : null;
};

module.exports = { getShorterAlternative, minMinutesSaved };
