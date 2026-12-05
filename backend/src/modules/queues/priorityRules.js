// visit reason -> priority suggested to the admin
const suggestions = {
  deadline_today: "high",
  accessibility: "high",
  general_question: "low",
  other: "medium",
};

const reasons = Object.keys(suggestions);

// null when no reason was given
const suggestPriority = (reason) => (reasons.includes(reason) ? suggestions[reason] : null);

module.exports = { reasons, suggestPriority };
