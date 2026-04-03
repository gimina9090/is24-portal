// ================================================================
// IS24 Landlord Portal — Main Server
// ================================================================
// Handles:
//   - IS24 OAuth 1.0a (3-legged) login flow
//   - Application form submission + storage
//   - Dashboard API endpoints
// ================================================================

require('dotenv').config();
const express = require('express');
const session = require('express-session');
const { OAuth } = require('oauth');
const https = require('https');
const path = require('path');
const db = require('./db');

const app = express();

// ── Config ───────────────────────────────────────────────────────
const IS24_ENV       = process.env.IS24_ENV || 'sandbox';
const BASE_URL       = IS24_ENV === 'sandbox'
  ? 'https://rest.sandbox-immobilienscout24.de'
  : 'https://rest.immobilienscout24.de';
const CONSUMER_KEY    = process.env.IS24_CONSUMER_KEY    || '';
const CONSUMER_SECRET = process.env.IS24_CONSUMER_SECRET || '';
const CALLBACK_URL    = process.env.CALLBACK_URL          || 'http://localhost:3000/auth/callback';
const PORT            = process.env.PORT                  || 3000;
const SESSION_SECRET  = process.env.SESSION_SECRET        || 'change-me';

// ── Middleware ───────────────────────────────────────────────────
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, '../public')));
app.use(session({
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 7 * 24 * 60 * 60 * 1000 } // 7 days
}));

// ── OAuth client ─────────────────────────────────────────────────
const oauth = new OAuth(
  `${BASE_URL}/restapi/security/oauth/request_token`,
  `${BASE_URL}/restapi/security/oauth/access_token`,
  CONSUMER_KEY,
  CONSUMER_SECRET,
  '1.0A',
  CALLBACK_URL,
  'HMAC-SHA1'
);

// Temporary token store (could use Redis in production)
const tokenStore = {};

// ── Auth middleware ──────────────────────────────────────────────
function requireAuth(req, res, next) {
  if (!req.session.user) {
    return res.status(401).json({ error: 'Not authenticated', redirect: '/' });
  }
  next();
}

// ── ROUTES ───────────────────────────────────────────────────────

// Pages
app.get('/', (req, res) => res.sendFile(path.join(__dirname, '../public/index.html')));
app.get('/dashboard', (req, res) => {
  if (!req.session.user) return res.redirect('/');
  res.sendFile(path.join(__dirname, '../public/dashboard.html'));
});
app.get('/apply/:exposeId', (req, res) => res.sendFile(path.join(__dirname, '../public/apply.html')));

// ── OAuth Step 1: Get request token ─────────────────────────────
app.get('/auth/login', (req, res) => {
  if (!CONSUMER_KEY) {
    return res.redirect('/?error=no_credentials');
  }
  oauth.getOAuthRequestToken((err, oauthToken, oauthTokenSecret) => {
    if (err) {
      console.error('[OAuth] Request token error:', err);
      return res.redirect('/?error=request_token_failed');
    }
    tokenStore[oauthToken] = oauthTokenSecret;
    const authorizeUrl = `${BASE_URL}/restapi/security/oauth/confirm_access?oauth_token=${oauthToken}`;
    console.log(`[OAuth] Redirecting to IS24: ${authorizeUrl}`);
    res.redirect(authorizeUrl);
  });
});

// ── OAuth Step 2+3: Callback — exchange verifier for access token
app.get('/auth/callback', (req, res) => {
  const { oauth_token, oauth_verifier } = req.query;
  if (!oauth_token || !oauth_verifier) return res.redirect('/?error=missing_params');

  const oauthTokenSecret = tokenStore[oauth_token];
  if (!oauthTokenSecret) return res.redirect('/?error=token_expired');

  oauth.getOAuthAccessToken(oauth_token, oauthTokenSecret, oauth_verifier,
    (err, accessToken, accessTokenSecret) => {
      if (err) {
        console.error('[OAuth] Access token error:', err);
        return res.redirect('/?error=access_token_failed');
      }
      delete tokenStore[oauth_token];

      // Get user info from IS24
      is24Get(`${BASE_URL}/restapi/api/offer/v1.0/user/me`, accessToken, accessTokenSecret, (userErr, userData) => {
        let username = 'unknown';
        try {
          if (userData) {
            const parsed = JSON.parse(userData);
            username = parsed['common.user']?.username ||
                       parsed.username ||
                       parsed['offer.user']?.username ||
                       accessToken.substring(0, 12);
          }
        } catch(e) {
          username = accessToken.substring(0, 12);
        }

        // Save to database
        db.upsertUser(username, accessToken, accessTokenSecret);

        // Set session
        req.session.user = { username, accessToken, accessTokenSecret };
        console.log(`[Auth] User logged in: ${username}`);
        res.redirect('/dashboard');
      });
    }
  );
});

// ── Logout ───────────────────────────────────────────────────────
app.get('/auth/logout', (req, res) => {
  req.session.destroy();
  res.redirect('/');
});

// ── API: Current user ─────────────────────────────────────────────
app.get('/api/me', requireAuth, (req, res) => {
  const { username } = req.session.user;
  res.json({ username, environment: IS24_ENV });
});

// ── API: Get single IS24 contact profile by ID ───────────────
// Calls GET /offer/v1.0/user/me/contact/{contactId}
// Use this to drill into one specific realtor contact profile
app.get('/api/is24/contact/:contactId', requireAuth, (req, res) => {
  const { accessToken, accessTokenSecret } = req.session.user;
  const { contactId } = req.params;

  // contactId can be:
  //   - a numeric Scout ID:  e.g. "58850320"
  //   - an external ID:      e.g. "ext-a001" (your own ID, prefixed with "ext-")
  const url = `${BASE_URL}/restapi/api/offer/v1.0/user/me/contact/${contactId}`;
  console.log(`[API] Fetching single contact: ${url}`);

  is24Get(url, accessToken, accessTokenSecret, (err, data) => {
    if (err) {
      return res.status(500).json({ error: 'IS24 request failed', details: err.message });
    }
    try {
      const json = JSON.parse(data);
      // IS24 returns "common.realtorContactDetail" (singular) for single contact
      const contact = json['common.realtorContactDetail'] || json;
      res.json({ success: true, contact, environment: IS24_ENV });
    } catch (e) {
      res.json({ success: false, raw: data });
    }
  });
});

// ── API: Get all IS24 contact profiles ───────────────────────
// Calls GET /offer/v1.0/user/me/contact
app.get('/api/is24/contacts', requireAuth, (req, res) => {
  const { accessToken, accessTokenSecret } = req.session.user;
  const url = `${BASE_URL}/restapi/api/offer/v1.0/user/me/contact`;
  console.log(`[API] Fetching all IS24 contacts: ${url}`);

  is24Get(url, accessToken, accessTokenSecret, (err, data) => {
    if (err) {
      return res.status(500).json({ error: 'IS24 request failed', details: err.message });
    }
    try {
      const json = JSON.parse(data);
      const list = json['common.realtorContactDetailsList'];
      const raw = list?.realtorContactDetails || [];
      const contacts = Array.isArray(raw) ? raw : [raw];
      res.json({ success: true, contacts, total: contacts.length, environment: IS24_ENV });
    } catch (e) {
      res.json({ success: false, raw: data });
    }
  });
});

// ── API: Get stats ────────────────────────────────────────────────
app.get('/api/stats', requireAuth, (req, res) => {
  const stats = db.getStats(req.session.user.username);
  res.json(stats);
});

// ── API: Get all applications ────────────────────────────────────
app.get('/api/applications', requireAuth, (req, res) => {
  const apps = db.getApplications(req.session.user.username);
  res.json(apps);
});

// ── API: Get single application ──────────────────────────────────
app.get('/api/applications/:id', requireAuth, (req, res) => {
  const app = db.getApplicationById(req.params.id, req.session.user.username);
  if (!app) return res.status(404).json({ error: 'Not found' });
  res.json(app);
});

// ── API: Update application status ───────────────────────────────
app.patch('/api/applications/:id/status', requireAuth, (req, res) => {
  const { status } = req.body;
  if (!['new', 'read', 'accepted', 'rejected'].includes(status)) {
    return res.status(400).json({ error: 'Invalid status' });
  }
  db.updateApplicationStatus(req.params.id, req.session.user.username, status);
  res.json({ ok: true });
});

// ── API: Submit application (from tenant contact form) ────────────
// This is called when a tenant fills out the contact form on your site
// Stores full application in YOUR database AND forwards to IS24
app.post('/api/apply/:exposeId', (req, res) => {
  const { exposeId } = req.params;
  const body = req.body;

  // Determine which landlord owns this expose
  // In production: look up landlordUsername from your listings table
  const landlordUsername = body.landlord_username || 'demo_landlord';

  // Save application to YOUR database
  const appData = {
    landlord_username: landlordUsername,
    property_id: exposeId,
    property_title: body.property_title || `Expose #${exposeId}`,
    salutation: body.salutation || 'NO_SALUTATION',
    firstname: body.firstname || '',
    lastname: body.lastname || '',
    email: body.email || '',
    phone: body.phone || '',
    street: body.street || '',
    house_number: body.house_number || '',
    postcode: body.postcode || '',
    city: body.city || '',
    message: body.message || '',
    move_in_date: body.move_in_date || '',
    persons: parseInt(body.persons) || 1,
    pets: body.pets || 'No',
    employment: body.employment || '',
    income: body.income || '',
    schufa_provided: body.schufa_provided === 'true' ? 1 : 0,
    app_package_complete: body.app_package_complete === 'true' ? 1 : 0,
  };

  db.saveApplication(appData);
  console.log(`[App] New application saved for expose ${exposeId} from ${appData.email}`);

  // Also forward to IS24 via contact API (if IS24 credentials exist)
  // This sends an email to the landlord via IS24 as well
  if (CONSUMER_KEY && body.send_to_is24 !== 'false') {
    const is24Payload = JSON.stringify({
      'expose.contactForm': {
        '@xmlns': { common: 'http://rest.immobilienscout24.de/schema/common/1.0' },
        salutation: appData.salutation,
        firstname: appData.firstname,
        lastname: appData.lastname,
        phoneNumber: appData.phone,
        emailAddress: appData.email,
        message: appData.message,
        address: {
          '@xsi.type': 'common:Address',
          street: appData.street,
          houseNumber: appData.house_number,
          postcode: appData.postcode,
          city: appData.city
        }
      }
    });

    // Use two-legged OAuth (no user token needed for contact form)
    const is24Url = `${BASE_URL}/restapi/api/search/v1.0/expose/${exposeId}/contact`;
    const authHeader = oauth.authHeader(is24Url, '', '', 'POST');

    const urlObj = new URL(is24Url);
    const options = {
      hostname: urlObj.hostname,
      path: urlObj.pathname,
      method: 'POST',
      headers: {
        'Authorization': authHeader,
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      }
    };

    const is24Req = https.request(options, (is24Res) => {
      console.log(`[IS24] Contact form forwarded, status: ${is24Res.statusCode}`);
    });
    is24Req.on('error', (e) => console.error('[IS24] Contact forward error:', e.message));
    is24Req.write(is24Payload);
    is24Req.end();
  }

  res.json({ ok: true, message: 'Application received' });
});

// ── API: Server status ────────────────────────────────────────────
app.get('/api/status', (req, res) => {
  res.json({
    status: 'running',
    environment: IS24_ENV,
    credentialsConfigured: !!(CONSUMER_KEY && CONSUMER_SECRET),
    loggedIn: !!req.session.user,
    username: req.session.user?.username || null
  });
});

// ── Helper: IS24 authenticated GET ───────────────────────────────
function is24Get(url, accessToken, accessTokenSecret, callback) {
  const authHeader = oauth.authHeader(url, accessToken, accessTokenSecret, 'GET');
  const urlObj = new URL(url);
  const options = {
    hostname: urlObj.hostname,
    path: urlObj.pathname + urlObj.search,
    method: 'GET',
    headers: { 'Authorization': authHeader, 'Accept': 'application/json' }
  };
  const req = https.request(options, (r) => {
    let body = '';
    r.on('data', c => body += c);
    r.on('end', () => callback(null, body));
  });
  req.on('error', callback);
  req.end();
}

// ── Start ─────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log('');
  console.log('╔══════════════════════════════════════════════════╗');
  console.log('║   IS24 Landlord Portal                           ║');
  console.log(`║   Running at: http://localhost:${PORT}               ║`);
  console.log(`║   Environment: ${IS24_ENV.padEnd(34)}║`);
  console.log('╚══════════════════════════════════════════════════╝');
  console.log('');
  if (!CONSUMER_KEY) {
    console.log('⚠️  No IS24 credentials found in .env');
    console.log('   Copy .env.example to .env and add your keys.\n');
  } else {
    console.log('✓  IS24 credentials loaded\n');
  }
});
