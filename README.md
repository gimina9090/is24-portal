# IS24 Landlord Portal

A complete web application for landlords who list properties on ImmoScout24.
Landlords log in with their IS24 account via OAuth, and tenants can submit
full applications through your website. All application data is stored in
your own database.

---

## What This App Does

```
LANDLORD                          TENANT
    |                                |
    | Visit your site                | Visit /apply/EXPOSE_ID
    | Click "Login with IS24"        | Fill the contact form
    | Authorize via IS24 OAuth       | Submit application
    | See all tenant applications    |
    | Name, email, phone, income  <──┘ (stored in YOUR database)
    | Schufa, message, move-in date
    | Accept / reject applicants
```

**Important:** IS24 does NOT provide an API to read inbox messages or
applicant conversations. This app solves that by collecting applicant
data through YOUR own contact form and storing it in YOUR database.
IS24 is used only for landlord authentication (OAuth login).

---

## Files Overview

```
is24-portal/
├── src/
│   ├── server.js        ← Main Node.js server (OAuth + API routes)
│   └── db.js            ← SQLite database (stores users + applications)
├── public/
│   ├── index.html       ← Login page (landlord)
│   ├── dashboard.html   ← Applications inbox (landlord)
│   └── apply.html       ← Tenant contact/application form
├── db/                  ← Auto-created — contains portal.db (SQLite file)
├── .env.example         ← Copy this to .env and fill in your keys
├── package.json
└── README.md
```

---

## Requirements

### Software
- **Node.js** version 18 or higher
  Download from: https://nodejs.org
  Check your version: `node --version`

### IS24 Business Account
- A business account on ImmoScout24 (NOT a private/tenant account)
- API keys (Consumer Key + Consumer Secret) from IS24

---

## Step-by-Step Setup

### Step 1 — Get IS24 API Credentials

1. Go to: https://api.immobilienscout24.de
2. Click **"Manage Access"** (top right)
3. Log in with your ImmoScout24 **business account**
   - If you don't have one: create a business account first
   - Private accounts (tenant accounts) cannot access the API
4. Click **"Generate API Keys"**
5. Choose environment:
   - **Sandbox** — for testing (free, uses fake data)
   - **Production** — for real listings (costs money, see IS24 pricing)
6. Choose use case: **"Kundenwebsite / Immobilienverwaltungssoftware"**
7. Click generate — you will see:
   - **Consumer Key** (your API Key)
   - **Consumer Secret** (your API Secret/Password)
8. ⚠️  **SAVE THESE IMMEDIATELY** — the secret is shown only once!
9. Also create a **Sandbox test account** for testing:
   - Look for "Sandbox Account" section
   - Click "account erstellen"
   - Save the sandbox username and password shown

### Step 2 — Install the App

Open a terminal and run:

```bash
# Go into the project folder
cd is24-portal

# Install dependencies (Express, OAuth library, SQLite)
npm install
```

### Step 3 — Configure Your Environment

```bash
# Copy the example config file
cp .env.example .env
```

Now open `.env` in any text editor and fill in:

```env
IS24_CONSUMER_KEY=paste_your_consumer_key_here
IS24_CONSUMER_SECRET=paste_your_consumer_secret_here
IS24_ENV=sandbox
CALLBACK_URL=http://localhost:3000/auth/callback
SESSION_SECRET=any-random-long-string-here
PORT=3000
```

Generate a session secret with:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Step 4 — Run the App

```bash
npm start
```

You should see:
```
╔══════════════════════════════════════════════════╗
║   IS24 Landlord Portal                           ║
║   Running at: http://localhost:3000              ║
║   Environment: sandbox                           ║
╚══════════════════════════════════════════════════╝
✓  IS24 credentials loaded
```

Open http://localhost:3000 in your browser.

---

## How to Use

### As a Landlord

1. Open http://localhost:3000
2. Click **"Login with ImmoScout24"**
3. You are redirected to IS24's login page
4. Log in with your **sandbox test account** (not your main IS24 account)
5. Click "Authorize" — you are redirected back to your dashboard
6. You now see the applications inbox (empty at first)

### As a Tenant (Testing)

1. Open http://localhost:3000/apply/12345
   (replace 12345 with any expose ID from IS24)
2. Fill in the contact form with test data
3. Submit — the application appears in the landlord's dashboard

### Sharing the Contact Form

For each IS24 listing, the contact form URL is:
```
http://yourdomain.com/apply/EXPOSE_ID
```

Where `EXPOSE_ID` is the numeric ID from the IS24 listing URL.
For example: `https://www.immobilienscout24.de/expose/123456789`
→ Contact form: `http://yourdomain.com/apply/123456789`

---

## API Routes

| Route | Method | Description |
|-------|--------|-------------|
| `/` | GET | Login page |
| `/auth/login` | GET | Start OAuth flow → redirects to IS24 |
| `/auth/callback` | GET | IS24 redirects here after login |
| `/auth/logout` | GET | Log out |
| `/dashboard` | GET | Landlord applications inbox |
| `/apply/:exposeId` | GET | Tenant contact form |
| `/api/apply/:exposeId` | POST | Submit application (stores in DB) |
| `/api/applications` | GET | Get all applications (auth required) |
| `/api/applications/:id` | GET | Get one application |
| `/api/applications/:id/status` | PATCH | Update status (new/read/accepted/rejected) |
| `/api/stats` | GET | Dashboard stats |
| `/api/me` | GET | Current logged-in user |
| `/api/status` | GET | Server config status |

---

## Database

Applications are stored in `db/portal.db` (SQLite — no external database needed).

The `applications` table stores:
- Applicant: salutation, first name, last name, email, phone, address
- Application: message, move-in date, persons, pets, employment, income
- Documents: Schufa provided (yes/no), application package complete (yes/no)
- Meta: property ID, property title, status, timestamp

---

## Switching to Production (Real IS24 Data)

1. Get **production API keys** from https://api.immobilienscout24.de
2. Update `.env`:
   ```env
   IS24_CONSUMER_KEY=your_production_key
   IS24_CONSUMER_SECRET=your_production_secret
   IS24_ENV=production
   CALLBACK_URL=https://yourdomain.com/auth/callback
   ```
3. Note: production API use is **paid** — check IS24 Terms of Use for pricing

---

## Deploying to a Real Server

To run this on a real domain:

1. Deploy to a server (e.g. DigitalOcean, Hetzner, Railway, Render)
2. Set all `.env` variables as environment variables on the server
3. Update `CALLBACK_URL` to `https://yourdomain.com/auth/callback`
4. Use a process manager like PM2: `npm install -g pm2 && pm2 start src/server.js`
5. Put Nginx in front for HTTPS (required for production IS24 OAuth)

---

## Troubleshooting

**"No IS24 credentials configured"**
→ Check that your `.env` file exists and has the correct keys

**"Request token failed" / 401 error**
→ Wrong Consumer Key or Secret — double-check in `.env`

**"Token expired" on callback**
→ The OAuth flow took too long — try again

**Dashboard shows no applications**
→ Submit a test application via `/apply/12345` first

**"Cannot find module" error**
→ Run `npm install` again

---

## What IS24 API Cannot Do (Important!)

IS24's public API does NOT expose:
- User inbox messages or conversations
- Applicant data from IS24's internal messaging system
- Email addresses of people who messaged via IS24's built-in contact form

This app works around this by having tenants submit through YOUR form,
so the data is captured in YOUR database. IS24 is used only for:
- Landlord authentication (OAuth login)
- Retrieving property listing information
- Forwarding the contact request to IS24 (optional, sends an email)

---

## Support & Resources

- IS24 API Docs: https://api.immobilienscout24.de/api-docs/get-started/introduction/
- OAuth Guide: https://api.immobilienscout24.de/api-docs/authentication/three-legged/
- API Permission Request: https://api.immobilienscout24.de/more/api-permission-request/
- IS24 Developer FAQ: https://api.immobilienscout24.de/more/faq/faq-developer/
