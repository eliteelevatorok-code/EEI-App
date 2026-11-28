// Builds the test rig's fake dashboard (same tabs and 77 Elevators columns as the
// live one, all FAKE data) plus fake keys. Usage: node tests/rig/seed.mjs <dir>
// Writes <dir>/state.json, <dir>/env.sh and <dir>/seed-rows.json.
import { generateKeyPairSync, createECDH, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import webpush from "web-push";

const dir = process.argv[2] || "/tmp/eei-rig";
mkdirSync(dir, { recursive: true });

// Column names in sheet order — the same order as COL in src/lib/sheet.ts.
const KEYS = ["okla", "building", "area", "city", "account", "contact", "email", "phone", "maintCo", "maintContact", "maintEmail", "maintPhone", "type", "floors",
  "cycle", "price", "moneyPath", "due", "twoMoEmail", "quote", "po", "scheduling", "maintConfirm", "accessReminder", "visit", "tripDay", "report", "invoice", "followUps",
  "paid", "newTimer", "notes", "nextAction", "token", "poNumber", "poFile", "invoiceId", "active", "safetyTest", "safetyTestDate", "reportFile", "invoiceDate",
  "serial", "permit", "manufacturer", "capacity", "speed", "rise", "openings", "landings", "deviceType", "machineType", "installedYear", "codeYear", "entityType",
  "owner", "ownerAddress", "ownerCity", "ownerState", "ownerZip", "locationAddress", "locationZip", "county", "lastReport", "ftHeadsUp", "ftQuote", "ftSafety",
  "ftScheduling", "ftAccess", "bookedAt", "bookingEvent", "schedSentAt", "natureOfBusiness", "hoistwayLocation", "deviceLocation", "ownerAttention", "bookingNudge"];
const HEADERS = ["OK #", "Building", "Area", "City", "Account", "Contact", "Email", "Phone", "Maint. Co.", "Maint. Contact", "Maint. Email", "Maint. Phone", "Type", "Floors",
  "Cycle", "Price", "Money path", "Due", "2-mo email", "Quote", "PO", "Scheduling email", "Maint. confirm", "Access reminder", "Visit", "Trip day", "Report", "Invoice",
  "Follow-ups", "Paid", "Next year set up", "Notes", "Next action", "Link code (automatic, leave alone)", "PO #", "PO file", "QB Invoice ID", "Active",
  "Safety test passed (last 12 mo)", "Safety test date", "Report file", "Invoice date", "Serial #", "Permit #", "Manufacturer", "Capacity (lbs)", "Speed (FPM)", "Rise",
  "Openings", "# of landings", "Device type", "Machine type", "Installed year", "Code year", "Entity type", "Owner", "Owner address", "Owner city", "Owner state",
  "Owner zip", "Location address", "Location zip", "County", "Last report (Drive link)", "Fast track: heads-up at (UTC)", "Fast track: quote at (UTC)",
  "Fast track: safety Q at (UTC)", "Fast track: scheduling at (UTC)", "Fast track: access at (UTC)", "Booking: picked time (UTC)", "Booking: Calendly event",
  "Scheduling sent at (UTC)", "Nature of business", "Hoistway location", "Device location in hoistway", "Owner attention", "Booking reminder (automatic, leave alone)"];
if (KEYS.length !== 77 || HEADERS.length !== 77) throw new Error("seed: column lists must be 77 long");

// Dates relative to today in Oklahoma, as M/D/YYYY.
const [ty, tm, td] = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" }).split("-").map(Number);
const day = (n) => {
  const d = new Date(Date.UTC(ty, tm - 1, td + n));
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}/${d.getUTCFullYear()}`;
};
const tok = () => randomBytes(16).toString("hex");
const base = (okla, building, extra = {}) => ({
  okla, building, area: "OKC Metro", city: "Oklahoma City", account: "Rig Test Co", contact: "Pat Example", email: `cust${okla}@example.com`, phone: "(405) 555-0100",
  maintCo: "Otis", maintContact: "Sam Maint", maintEmail: `maint${okla}@example.com`, maintPhone: "(405) 555-0101", type: "Passenger", floors: "4", cycle: "1",
  price: "$350.00", moneyPath: "Quote to PO to invoice", token: tok(), active: "", serial: "S-" + okla, manufacturer: "Otis", capacity: "2500", speed: "150",
  deviceType: "Passenger", machineType: "Hydraulic", owner: "Rig Owner LLC", ownerAddress: "1 Test St", ownerCity: "Oklahoma City", ownerState: "OK", ownerZip: "73102",
  locationAddress: "1 Test St", locationZip: "73102", county: "Oklahoma", ...extra,
});
// FAKE elevators, each one a situation worth attacking. OK #s start 9900xx so
// they can never be confused with a real elevator.
const ELEVATORS = [
  base("990001", "Heads-up due (70 days)", { due: day(70) }),
  base("990002", "Quote due (50 days)", { due: day(50), twoMoEmail: "Sent" }),
  base("990003", "Invoice-only, no price", { due: day(40), price: "", moneyPath: "Invoice only", twoMoEmail: "Sent" }),
  base("990004", "No customer email", { due: day(45), email: "" }),
  base("990005", "Never inspected (no due date)", { due: "" }),
  base("990006", "Red-tagged last visit", { due: "", notes: "11/1/2026: RED TAG — door lock", report: "Done", visit: "Inspected" }),
  base("990007", "Switched off", { due: day(20), active: "Off" }),
  base("990008", "Booked tomorrow", { due: day(25), twoMoEmail: "Sent", quote: "Sent", po: "Received", scheduling: "Sent", visit: "Booked", tripDay: day(1), safetyTest: "Yes", safetyTestDate: day(-100) }),
  base("990009", "Invoiced 40 days ago, unpaid", { due: day(325), visit: "Inspected", tripDay: day(-42), report: "Done", invoice: "Sent", invoiceId: "1001", invoiceDate: day(-40), followUps: "1" }),
  base("990010", "Paid this cycle", { due: day(330), visit: "Inspected", tripDay: day(-35), report: "Done", invoice: "Sent", invoiceId: "1002", paid: "Paid", invoiceDate: day(-34) }),
  base("990011", "Hand-typed mess", { due: "13/45/2026", active: " off ", price: "1,250", cycle: "2 yr" }),
  base("990012", "Duplicate OK # (first)", { due: day(90) }),
  base("990012", "Duplicate OK # (second)", { due: day(91) }),
  { okla: "" }, // a blank line in the middle of the list
  base("990014", "🏢 Ünïcode Tower — " + "very long name ".repeat(12), { due: day(15) }),
  base("990015", "Residence (Res cycle)", { due: day(55), cycle: "Res", type: "Residential" }),
  base("990016", "Overdue, not inspected", { due: day(-20), twoMoEmail: "Sent", quote: "Sent" }),
  base("990017", "Cycle zero", { due: day(60), cycle: "0" }),
  base("990018", "Paid but never invoiced", { due: day(200), paid: "Paid", invoice: "" }),
  base("990019", "Red tag in notes but due date set", { due: day(30), notes: "RED TAG 10/2/2026" }),
  base("990020", "=HYPERLINK(\"http://evil.example\",\"click\")", { due: day(80), email: "=1+1" }),
  base("990021", "Two-year cycle", { due: day(65), cycle: "2" }),
];
const row = (o) => KEYS.map((k) => o[k] ?? "");

// Fake keys.
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const serviceAccount = { type: "service_account", project_id: "eei-rig", private_key_id: "rig", private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
  client_email: "rig@eei-rig.iam.gserviceaccount.com", client_id: "1", token_uri: "https://oauth2.googleapis.com/token" };
const vapid = webpush.generateVAPIDKeys();
// Two fake phones subscribed to alerts; the rig keeps their private keys so it
// can read every alert that would have buzzed Robert's phone.
const phones = [1, 2].map((n) => {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const sub = { endpoint: `https://push.rig.test/phone${n}`, keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") } };
  return { sub, privateKey: ecdh.getPrivateKey().toString("base64url") };
});

const state = {
  sheets: {
    Elevators: [HEADERS, ...ELEVATORS.map(row)],
    Emails: [["Email", "When it goes", "Sent to", "Subject", "Body"]],
    Config: [
      ["vapidPublic", vapid.publicKey], ["vapidPrivate", vapid.privateKey], ["pushContact", "mailto:rig@example.com"], ["pushRunSecret", "rig-scheduler-key"],
      ["devClientId", "rig-dev-client"], ["devClientSecret", "rig-dev-secret"], ["sandboxRealmId", "9130000000000000"], ["qbRefreshToken", "rig-qb-refresh"],
      ["masterSwitch", "On"], ["alertsSent", ""], ["problemsSent", ""], ["googleDriveToken", "rig-drive-refresh"], ["reminders", "[]"],
    ],
    PushSubs: [["endpoint", "subscription", "added"], ...phones.map((p) => [p.sub.endpoint, JSON.stringify(p.sub), "2026-11-01T00:00:00Z", ""])],
    "QB log": [["When (Oklahoma)", "Company", "What the app was doing", "What QuickBooks said", "Intuit tracking # (intuit_tid)"]],
    Payments: [["Paid on", "OK #", "Building", "Account", "Amount", "Invoice #", "Trip day", "Logged at"]],
    "Calendly used": [["Calendly event", "Used on (UTC)", "OK #", "Building", "Booked day"]],
    "Page log": [["When (Oklahoma)", "Page", "OK #", "Building", "What happened", "Detail", "Phone / browser", "Full browser info"]],
    "Unpaid bills": [["Billed on", "OK #", "Building", "Account", "Amount", "Invoice #", "Trip day", "Carried over at", "Paid on"]],
  },
  drive: {},
  qb: {
    customers: [], items: [], next: 2000,
    invoices: [
      { Id: "1001", SyncToken: "0", DocNumber: "1001", TotalAmt: 350, Balance: 350 },
      { Id: "1002", SyncToken: "0", DocNumber: "1002", TotalAmt: 350, Balance: 0 },
    ],
  },
  calendly: {},
  pushKeys: Object.fromEntries(phones.map((p) => [p.sub.endpoint, { privateKey: p.privateKey, publicKey: p.sub.keys.p256dh, auth: p.sub.keys.auth }])),
};
writeFileSync(join(dir, "state.json"), JSON.stringify(state));
writeFileSync(join(dir, "seed-rows.json"), JSON.stringify({ headers: HEADERS, keys: KEYS, rows: ELEVATORS.map(row) }, null, 1));
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
writeFileSync(join(dir, "env.sh"), [
  `export GOOGLE_SERVICE_ACCOUNT_JSON=${q(JSON.stringify(serviceAccount))}`,
  `export GOOGLE_OAUTH_CLIENT_ID=rig-oauth-client GOOGLE_OAUTH_CLIENT_SECRET=rig-oauth-secret`,
  `export CALENDLY_TOKEN=rig-calendly-token ANTHROPIC_API_KEY=rig-anthropic-key`,
  `export ALLOWLIST_EMAILS=rig@example.com`,
  "",
].join("\n"));
console.log(`seeded ${ELEVATORS.length} fake elevator rows into ${dir}`);
