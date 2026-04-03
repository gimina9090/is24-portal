// ================================================================
// Database — SQLite via better-sqlite3
// All application submissions are stored locally in db/portal.db
// In production, swap this for PostgreSQL or MySQL
// ================================================================

const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DB_DIR = path.join(__dirname, '..', 'db');
const DB_PATH = path.join(DB_DIR, 'portal.db');

if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });

const db = new Database(DB_PATH);

// Enable WAL mode for better performance
db.pragma('journal_mode = WAL');

// ── Create tables ────────────────────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    is24_username TEXT UNIQUE NOT NULL,
    access_token TEXT NOT NULL,
    access_token_secret TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    last_login DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS applications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    landlord_username TEXT NOT NULL,
    property_id TEXT,
    property_title TEXT,
    status TEXT DEFAULT 'new',

    -- Applicant personal info
    salutation TEXT,
    firstname TEXT,
    lastname TEXT,
    email TEXT,
    phone TEXT,
    street TEXT,
    house_number TEXT,
    postcode TEXT,
    city TEXT,

    -- Application details
    message TEXT,
    move_in_date TEXT,
    persons INTEGER,
    pets TEXT,
    employment TEXT,
    income TEXT,
    schufa_provided INTEGER DEFAULT 0,
    app_package_complete INTEGER DEFAULT 0,

    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

// ── User methods ─────────────────────────────────────────────────

function upsertUser(username, accessToken, accessTokenSecret) {
  return db.prepare(`
    INSERT INTO users (is24_username, access_token, access_token_secret, last_login)
    VALUES (?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(is24_username) DO UPDATE SET
      access_token = excluded.access_token,
      access_token_secret = excluded.access_token_secret,
      last_login = CURRENT_TIMESTAMP
  `).run(username, accessToken, accessTokenSecret);
}

function getUserByUsername(username) {
  return db.prepare('SELECT * FROM users WHERE is24_username = ?').get(username);
}

// ── Application methods ──────────────────────────────────────────

function saveApplication(data) {
  return db.prepare(`
    INSERT INTO applications (
      landlord_username, property_id, property_title,
      salutation, firstname, lastname, email, phone,
      street, house_number, postcode, city,
      message, move_in_date, persons, pets,
      employment, income, schufa_provided, app_package_complete
    ) VALUES (
      @landlord_username, @property_id, @property_title,
      @salutation, @firstname, @lastname, @email, @phone,
      @street, @house_number, @postcode, @city,
      @message, @move_in_date, @persons, @pets,
      @employment, @income, @schufa_provided, @app_package_complete
    )
  `).run(data);
}

function getApplications(landlordUsername) {
  return db.prepare(`
    SELECT * FROM applications
    WHERE landlord_username = ?
    ORDER BY created_at DESC
  `).all(landlordUsername);
}

function getApplicationById(id, landlordUsername) {
  return db.prepare(`
    SELECT * FROM applications
    WHERE id = ? AND landlord_username = ?
  `).get(id, landlordUsername);
}

function updateApplicationStatus(id, landlordUsername, status) {
  return db.prepare(`
    UPDATE applications SET status = ?
    WHERE id = ? AND landlord_username = ?
  `).run(status, id, landlordUsername);
}

function getStats(landlordUsername) {
  const total = db.prepare('SELECT COUNT(*) as c FROM applications WHERE landlord_username = ?').get(landlordUsername);
  const newCount = db.prepare("SELECT COUNT(*) as c FROM applications WHERE landlord_username = ? AND status = 'new'").get(landlordUsername);
  const props = db.prepare('SELECT COUNT(DISTINCT property_id) as c FROM applications WHERE landlord_username = ?').get(landlordUsername);
  return {
    total: total.c,
    new: newCount.c,
    properties: props.c
  };
}

module.exports = {
  upsertUser,
  getUserByUsername,
  saveApplication,
  getApplications,
  getApplicationById,
  updateApplicationStatus,
  getStats
};
