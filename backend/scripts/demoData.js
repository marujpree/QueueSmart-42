// npm run db:demo   adds extra demo data. Only adds, safe to run twice.
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env"), quiet: true });

const { query, closeDb } = require("../src/db/db");
const { register } = require("../src/modules/auth/service");
const { createService, listServices } = require("../src/modules/services/service");
const { joinQueue, getMyEntry } = require("../src/modules/queues/queueService");

// each pair shares a category; the first one gets the long line
const services = [
  { name: "Advising - Main Office", description: "Course planning at the main advising office.", durationMinutes: 15, category: "Advising", waiting: 3 },
  { name: "Advising - Library", description: "Course planning at the library advising desk.", durationMinutes: 15, category: "Advising", waiting: 0 },
  { name: "Tech Help - Student Center", description: "Wi-Fi, password and laptop help.", durationMinutes: 10, category: "Tech Help", waiting: 3 },
  { name: "Tech Help - Library", description: "Wi-Fi, password and laptop help at the library.", durationMinutes: 10, category: "Tech Help", waiting: 1 },
];

const visitReasons = ["deadline_today", "general_question", "accessibility"];

const names = ["Maria Lopez", "James Carter", "Priya Patel", "Omar Haddad", "Emily Chen", "Noah Brooks", "Sofia Ramirez"];

// served visits over the past week, at different hours
const pastDays = 7;
const pastHours = [{ hour: 9, wait: 10 }, { hour: 12, wait: 40 }, { hour: 15, wait: 5 }];

const findUserId = async (email) =>
  (await query("SELECT id FROM user_credentials WHERE email = $1", [email])).rows[0]?.id;

const ensureUser = async (fullName) => {
  const [firstName, lastName] = fullName.split(" ");
  const email = `${firstName}.${lastName}@demo.example.com`.toLowerCase();
  return (await findUserId(email)) ??
    (await register({ firstName, lastName, email, password: "Password1" })).id;
};

const addPastVisits = async (service, queueId, userIds) => {
  let visit = 0;
  for (let day = 1; day <= pastDays; day += 1) {
    for (const { hour, wait } of pastHours) {
      const userId = userIds[visit++ % userIds.length];
      const joined = new Date();
      joined.setDate(joined.getDate() - day);
      joined.setHours(hour, 0, 0, 0);
      const served = new Date(joined.getTime() + wait * 60 * 1000);
      const { rows: [{ id }] } = await query(
        "INSERT INTO queue_entries (queue_id, user_id, position, join_time, status, updated_at) VALUES ($1, $2, 1, $3, 'served', $4) RETURNING id",
        [queueId, userId, joined, served]
      );
      await query(
        "INSERT INTO queue_history (user_id, service_id, service_name, outcome, entry_id, created_at) VALUES ($1, $2, $3, 'Served', $4, $5)",
        [userId, service.id, service.name, id, served]
      );
    }
  }
};

const addDemoData = async () => {
  const userIds = [];
  for (const name of names) userIds.push(await ensureUser(name));

  const existing = await listServices();
  let nextUser = 0;
  const added = [];
  for (const { waiting, ...details } of services) {
    let service = existing.find((s) => s.name === details.name);
    if (!service) {
      service = await createService({ ...details, priority: "medium" });
      const { rows: [queue] } = await query("SELECT id FROM queues WHERE service_id = $1", [service.id]);
      await addPastVisits(service, queue.id, userIds);
      added.push(service.name);
    }
    // top up the line; someone already waiting anywhere is left where they are
    for (const [index, userId] of userIds.slice(nextUser, nextUser + waiting).entries()) {
      const reason = visitReasons[index % visitReasons.length];
      if (!(await getMyEntry(userId))) await joinQueue(userId, { serviceId: service.id, reason });
    }
    nextUser += waiting;
  }
  return added;
};

module.exports = { addDemoData };

if (require.main === module) {
  addDemoData()
    .then((added) => console.log(added.length ? `Added: ${added.join(", ")}` : "Demo services already there. Lines topped up."))
    .catch((err) => { console.error("Demo data failed:", err.message); process.exitCode = 1; })
    .finally(() => closeDb());
}
