// Anonymous aggregate counters. No IP, cookies, user agents or visitor identifiers stored.
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { getDb } = require('./database');
const dashboardRouter = express.Router();
const analyticsLoginLimiter = require('express-rate-limit')({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many dashboard requests. Please try again later.'
});
let cleanupTimer;
function purgeOldRecords(db, done = () => {}) {
  db.run("DELETE FROM private_analytics WHERE event = 'search_term' AND day < date('now','-29 days')", err => {
    if (err) return done(err);
    db.run("DELETE FROM private_visitors WHERE day < date('now','-29 days')", done);
  });
}
function scheduledCleanup(db) {
  purgeOldRecords(db, err => { if (err) console.error('Analytics retention cleanup error:', err.message); });
}
function safeSearchTerm(value) {
  const raw = String(value).trim();
  const term = raw.slice(0, 100);
  // Avoid retaining obvious contact details or identifiers in search terms.
  if (/@|https?:|www\.|\b(?:\d[\s().-]*){7,}|\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/i.test(raw)) return '[redacted search]';
  return term.replace(/[\x00-\x1f]/g, '');
}

function initAnalytics() {
  return new Promise((resolve, reject) => {
    const db = getDb();
    db.run(`CREATE TABLE IF NOT EXISTS private_analytics (
      day TEXT NOT NULL, event TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '',
      count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(day,event,detail)
    )`, err => {
      if (err) return reject(err);
      db.run(`CREATE TABLE IF NOT EXISTS private_visitors (day TEXT NOT NULL, visitor TEXT NOT NULL, PRIMARY KEY(day,visitor))`, e => {
        if (e) return reject(e);
        purgeOldRecords(db, err => {
          if (err) return reject(err);
          if (!cleanupTimer) { cleanupTimer = setInterval(() => scheduledCleanup(db), 60 * 60 * 1000); cleanupTimer.unref(); }
          resolve();
        });
      });
    });
  });
}
function count(event, detail = '') {
  if (!['page_view','search','store_click'].includes(event)) return;
  // Limit text and avoid logging free-form data. Search terms may still contain personal data.
  detail = event === 'store_click' ? String(detail).slice(0,100).replace(/[^a-z0-9.-]/gi,'') : ''; 
  const db = getDb();
  if (!db) return;
  db.run(`INSERT INTO private_analytics (day,event,detail,count)
    VALUES (date('now'),?,?,1)
    ON CONFLICT(day,event,detail) DO UPDATE SET count=count+1`,
    [event, detail], err => { if (err) console.error('Analytics counter error:', err.message); });
  if (event === 'search') {
    const term = safeSearchTerm(arguments[1]);
    db.run(`INSERT INTO private_analytics (day,event,detail,count)
      VALUES (date('now'),'search_term',?,1)
      ON CONFLICT(day,event,detail) DO UPDATE SET count=count+1`,
      [term], err => { if (err) console.error('Analytics search term error:',err.message); });
  }
}
// Admin sessions are separate from visitor analytics.
const cookieName='__Secure-pe_admin';
const sessions=new Map();
const digest=v=>crypto.createHash('sha256').update(v).digest('hex');
const cookieOptions={httpOnly:true,secure:true,sameSite:'strict',path:'/private-analytics'};
function sessionKey(req){const m=(req.get('cookie')||'').match(/(?:^|;\s*)__Secure-pe_admin=([a-f0-9]{64})(?:;|$)/);return m?digest(m[1]):'';}
function sessionValid(req){const k=sessionKey(req),s=sessions.get(k);if(!s)return false;if(s.expires<=Date.now()||s.password!==digest(process.env.ANALYTICS_PASSWORD||'')){sessions.delete(k);return false;}return true;}
function authorized(req,res,next){if(sessionValid(req))return next();if(req.path==='/')return res.redirect(303,'/private-analytics/login');return res.sendStatus(401);}
function sameOrigin(req,res,next){if(req.get('sec-fetch-site')!=='same-origin')return res.sendStatus(403);next();}
dashboardRouter.use((req,res,next)=>{res.set('Cache-Control','no-store');res.set('X-Robots-Tag','noindex, nofollow');res.set('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");next();});
dashboardRouter.get('/login',(req,res)=>{
 if(sessionValid(req))return res.redirect(303,'/private-analytics/');
 res.type('html').send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>PriceEngine admin login</title><style>body{font:16px system-ui;background:#f4f6fb;color:#17213c;padding:24px}main{max-width:420px;margin:40px auto;background:white;padding:24px;border-radius:16px}input,button{font:inherit;padding:12px;box-sizing:border-box}input:not([type=checkbox]),button{width:100%;margin:8px 0}button{background:#17213c;color:white;border:0;border-radius:8px}</style><main><h1>Private analytics</h1><form method="post" action="/private-analytics/login"><label>Username<input name="username" autocomplete="username" value="admin" required></label><label>Password<input name="password" type="password" autocomplete="current-password" required></label><label><input type="checkbox" name="remember" value="yes"> Remember this device for up to 30 days</label><button>Sign in</button></form><p>Safari can save your login in Apple Passwords and use Face ID to autofill it. A server restart may require signing in again.</p></main></html>`);
});
dashboardRouter.post('/login',analyticsLoginLimiter,sameOrigin,express.urlencoded({extended:false,limit:'4kb'}),(req,res)=>{
 const password=process.env.ANALYTICS_PASSWORD;
 if(!password||password.length<16)return res.sendStatus(503);
 if(typeof req.body.password!=='string'||!crypto.timingSafeEqual(Buffer.from(digest(req.body.password),'hex'),Buffer.from(digest(password),'hex')))return res.status(401).type('text').send('Incorrect password. Go back and try again.');
 for(const [k,s] of sessions)if(s.expires<=Date.now())sessions.delete(k);
 sessions.delete(sessionKey(req));if(sessions.size>=1000)return res.sendStatus(503);
 const token=crypto.randomBytes(32).toString('hex'),remember=req.body.remember==='yes',ttl=remember?30*86400000:8*3600000;
 sessions.set(digest(token),{expires:Date.now()+ttl,password:digest(password)});
 res.cookie(cookieName,token,{...cookieOptions,...(remember?{maxAge:ttl}:{})});res.redirect(303,'/private-analytics/');
});
dashboardRouter.post('/logout',sameOrigin,(req,res)=>{sessions.delete(sessionKey(req));res.clearCookie(cookieName,cookieOptions);res.redirect(303,'/private-analytics/login');});
dashboardRouter.use(authorized);
dashboardRouter.get('/', (req,res)=>{res.type('html').send(fs.readFileSync(path.join(__dirname,'private-analytics-dashboard.html'),'utf8'));});
dashboardRouter.get('/data', (req,res)=>{
  const db=getDb();
  db.all(`SELECT day,event,detail,count FROM private_analytics
    WHERE event != 'search_term' OR day >= date('now','-29 days')
    ORDER BY day DESC, count DESC`,[],(err,rows)=>{
      if(err) return res.status(500).json({error:'Unable to read analytics'});
      db.all(`SELECT COUNT(DISTINCT CASE WHEN day=date('now') THEN visitor END) AS today,
        COUNT(DISTINCT CASE WHEN day>=date('now','-6 days') THEN visitor END) AS week,
        COUNT(DISTINCT visitor) AS month FROM private_visitors WHERE day>=date('now','-29 days')`,[],(e,v)=>{
          if(e) return res.status(500).json({error:'Unable to read visitor counts'});
          res.json({days:30,rows,visitors:v[0],visitorEnabled:visitorEnabled()});
        });
    });
});
// Explicit staging-only opt-in. No visitor identifier without consent.
const visitorEnabled = () => process.env.PRIVATE_VISITOR_MODE === 'staging-test';
function visitorEvent(req,res) {
  res.set('Cache-Control','no-store');
  if (!visitorEnabled()) return res.sendStatus(404);
  if (req.get('sec-fetch-site') !== 'same-origin' || !req.is('application/json')) return res.sendStatus(403);
  const {id, action} = req.body || {};
  if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id)) return res.sendStatus(400);
  const db = getDb();
  const hash = crypto.createHash('sha256').update(id).digest('hex');
  if (action === 'withdraw') return db.run('DELETE FROM private_visitors WHERE visitor=?',[hash],e=>res.sendStatus(e?500:204));
  if (action !== 'visit') return res.sendStatus(400);
  db.run("DELETE FROM private_visitors WHERE day < date('now','-29 days')",e=>{
    if(e) return res.sendStatus(500);
    db.run("INSERT OR IGNORE INTO private_visitors(day,visitor) VALUES(date('now'),?)",[hash],e=>res.sendStatus(e?500:204));
  });
}
module.exports={initAnalytics,count,dashboardRouter,visitorEnabled,visitorEvent};
