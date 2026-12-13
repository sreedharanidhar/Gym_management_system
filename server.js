require("dotenv").config();
const express = require("express");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const sqlite3 = require("sqlite3").verbose();
const bcrypt = require("bcryptjs");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const QRCode = require("qrcode");
const path = require("path");
const fs = require("fs");

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, "data");
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new sqlite3.Database(path.join(DATA_DIR, "gym.sqlite"));

const run = (sql, params = []) => new Promise((resolve, reject) =>
  db.run(sql, params, function (err) { if (err) reject(err); else resolve({ id: this.lastID, changes: this.changes }); }));
const get = (sql, params = []) => new Promise((resolve, reject) =>
  db.get(sql, params, (err, row) => err ? reject(err) : resolve(row)));
const all = (sql, params = []) => new Promise((resolve, reject) =>
  db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows)));

async function init() {
  await run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT UNIQUE,
    mobile TEXT UNIQUE, password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'client',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await run(`CREATE TABLE IF NOT EXISTS plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, duration_days INTEGER NOT NULL,
    price REAL NOT NULL, description TEXT DEFAULT ''
  )`);
  await run(`CREATE TABLE IF NOT EXISTS memberships (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, plan_id INTEGER NOT NULL,
    start_date TEXT NOT NULL, end_date TEXT NOT NULL, amount REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'active', FOREIGN KEY(user_id) REFERENCES users(id),
    FOREIGN KEY(plan_id) REFERENCES plans(id)
  )`);
  await run(`CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, amount REAL NOT NULL,
    paid_on TEXT NOT NULL, method TEXT DEFAULT 'Cash', note TEXT DEFAULT '',
    FOREIGN KEY(user_id) REFERENCES users(id)
  )`);
  await run(`CREATE TABLE IF NOT EXISTS attendance (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
    checked_in TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, method TEXT DEFAULT 'manual',
    FOREIGN KEY(user_id) REFERENCES users(id)
  )`);
  await run(`CREATE TABLE IF NOT EXISTS achievements (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, title TEXT NOT NULL,
    detail TEXT DEFAULT '', awarded_on TEXT NOT NULL DEFAULT CURRENT_DATE,
    FOREIGN KEY(user_id) REFERENCES users(id)
  )`);
  const count = await get("SELECT COUNT(*) AS n FROM plans");
  if (!count.n) {
    await run("INSERT INTO plans(name,duration_days,price,description) VALUES(?,?,?,?)", ["Monthly",30,1200,"Full gym access for 30 days"]);
    await run("INSERT INTO plans(name,duration_days,price,description) VALUES(?,?,?,?)", ["Quarterly",90,3200,"Three months of training"]);
    await run("INSERT INTO plans(name,duration_days,price,description) VALUES(?,?,?,?)", ["Annual",365,11000,"Best value annual membership"]);
  }
  const ownerEmail = (process.env.OWNER_EMAIL || "owner@gym.local").toLowerCase();
  const owner = await get("SELECT id FROM users WHERE role='owner' LIMIT 1");
  if (!owner) {
    const hash = await bcrypt.hash(process.env.OWNER_PASSWORD || "ChangeMe123!", 12);
    await run("INSERT INTO users(name,email,password_hash,role) VALUES(?,?,?,'owner')",
      ["Gym Owner", ownerEmail, hash]);
  }
}
const asyncRoute = fn => (req,res,next) => Promise.resolve(fn(req,res,next)).catch(next);
const cleanUser = u => ({ id:u.id, name:u.name, email:u.email, mobile:u.mobile, role:u.role });
const auth = (req,res,next) => req.session.user ? next() : res.status(401).json({error:"Please log in."});
const ownerOnly = (req,res,next) => req.session.user?.role === "owner" ? next() : res.status(403).json({error:"Owner access required."});

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit:"100kb" }));
app.use(express.urlencoded({ extended:false }));
app.use(session({
  store: new SQLiteStore({ db:"sessions.sqlite", dir:DATA_DIR }),
  secret: process.env.SESSION_SECRET || "development-only-change-this-secret",
  resave:false, saveUninitialized:false,
  cookie:{ httpOnly:true, sameSite:"lax", secure:process.env.NODE_ENV === "production", maxAge: 1000*60*60*8 }
}));
app.use("/api", rateLimit({ windowMs:15*60*1000, limit:180, standardHeaders:true, legacyHeaders:false }));
app.use(express.static(path.join(__dirname,"public")));

app.get("/api/config", (req,res) => res.json({ gymName:process.env.GYM_NAME || "IRON HOUSE FITNESS" }));
app.get("/api/me", (req,res) => res.json({ user:req.session.user || null }));

app.post("/api/signup", asyncRoute(async (req,res) => {
  const {name,identifier,password} = req.body;
  if (!name?.trim() || !identifier?.trim() || !password || password.length < 8)
    return res.status(400).json({error:"Enter your name, email or mobile, and a password of at least 8 characters."});
  const value = identifier.trim();
  const isEmail = value.includes("@");
  const email = isEmail ? value.toLowerCase() : null;
  const mobile = isEmail ? null : value.replace(/[^\d+]/g,"");
  if (!isEmail && mobile.replace(/\D/g,"").length < 8)
    return res.status(400).json({error:"Enter a valid email address or mobile number."});
  try {
    const hash = await bcrypt.hash(password,12);
    const result = await run("INSERT INTO users(name,email,mobile,password_hash,role) VALUES(?,?,?,?, 'client')",
      [name.trim(),email,mobile,hash]);
    const user = await get("SELECT * FROM users WHERE id=?", [result.id]);
    req.session.user = cleanUser(user);
    res.json({user:req.session.user});
  } catch(e) {
    if (String(e.message).includes("UNIQUE")) return res.status(409).json({error:"That email or mobile number is already registered."});
    throw e;
  }
}));

app.post("/api/login", asyncRoute(async (req,res) => {
  const {identifier,password} = req.body;
  const value = String(identifier || "").trim();
  const user = await get("SELECT * FROM users WHERE lower(email)=lower(?) OR mobile=?", [value,value]);
  if (!user || !(await bcrypt.compare(password || "",user.password_hash)))
    return res.status(401).json({error:"Invalid login details."});
  req.session.user = cleanUser(user);
  res.json({user:req.session.user});
}));

app.post("/api/logout", (req,res) => req.session.destroy(() => res.json({ok:true})));

app.get("/api/client/overview", auth, asyncRoute(async (req,res) => {
  if (req.session.user.role !== "client") return res.status(403).json({error:"Client account required."});
  const id = req.session.user.id;
  const membership = await get(`SELECT m.*,p.name AS plan_name FROM memberships m JOIN plans p ON p.id=m.plan_id
    WHERE m.user_id=? ORDER BY m.id DESC LIMIT 1`,[id]);
  const paid = await get("SELECT COALESCE(SUM(amount),0) AS total FROM payments WHERE user_id=?",[id]);
  const attendance = await get("SELECT COUNT(*) AS total FROM attendance WHERE user_id=?",[id]);
  const dues = membership ? Math.max(0,Number(membership.amount)-Number(paid.total)) : 0;
  const recent = await all("SELECT * FROM attendance WHERE user_id=? ORDER BY id DESC LIMIT 8",[id]);
  const payments = await all("SELECT * FROM payments WHERE user_id=? ORDER BY id DESC LIMIT 8",[id]);
  const achievements = await all("SELECT * FROM achievements WHERE user_id=? ORDER BY id DESC",[id]);
  res.json({membership,paid:paid.total,dues,attendance:attendance.total,recent,payments,achievements});
}));
app.put("/api/client/profile", auth, asyncRoute(async (req,res) => {
  if (req.session.user.role !== "client") return res.sendStatus(403);
  const {name,mobile} = req.body;
  await run("UPDATE users SET name=?,mobile=? WHERE id=?",[String(name||"").trim(),String(mobile||"").trim()||null,req.session.user.id]);
  const u = await get("SELECT * FROM users WHERE id=?",[req.session.user.id]);
  req.session.user = cleanUser(u); res.json({user:req.session.user});
}));
app.get("/api/client/qr", auth, asyncRoute(async (req,res) => {
  if (req.session.user.role !== "client") return res.sendStatus(403);
  const token = Buffer.from(`${req.session.user.id}:${Date.now()}`).toString("base64url");
  req.session.qrToken = token;
  res.json({token, image:await QRCode.toDataURL(token,{width:240,margin:1})});
}));

app.get("/api/owner/overview", auth, ownerOnly, asyncRoute(async (req,res) => {
  const clients = await get("SELECT COUNT(*) AS n FROM users WHERE role='client'");
  const paid = await get("SELECT COALESCE(SUM(amount),0) AS n FROM payments");
  const attendance = await get("SELECT COUNT(*) AS n FROM attendance WHERE date(checked_in)=date('now','localtime')");
  const dues = await all(`SELECT u.id,u.name,u.email,u.mobile,m.amount,COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.user_id=u.id),0) AS paid
    FROM users u LEFT JOIN memberships m ON m.id=(SELECT id FROM memberships WHERE user_id=u.id ORDER BY id DESC LIMIT 1)
    WHERE u.role='client'`);
  const clientRows = await all(`SELECT u.id,u.name,u.email,u.mobile,m.end_date,m.amount,
    (SELECT COALESCE(SUM(amount),0) FROM payments WHERE user_id=u.id) AS paid
    FROM users u LEFT JOIN memberships m ON m.id=(SELECT id FROM memberships WHERE user_id=u.id ORDER BY id DESC LIMIT 1)
    WHERE u.role='client' ORDER BY u.id DESC`);
  const recentAttendance = await all(`SELECT a.*,u.name FROM attendance a JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 10`);
  const recentPayments = await all(`SELECT p.*,u.name FROM payments p JOIN users u ON u.id=p.user_id ORDER BY p.id DESC LIMIT 10`);
  res.json({clients:clients.n,paid:paid.n,todayAttendance:attendance.n,dues:dues.reduce((s,x)=>s+Math.max(0,Number(x.amount||0)-Number(x.paid||0)),0),clientRows,recentAttendance,recentPayments});
}));
app.get("/api/owner/clients", auth, ownerOnly, asyncRoute(async (req,res) =>
  res.json(await all("SELECT id,name,email,mobile,created_at FROM users WHERE role='client' ORDER BY id DESC"))));
app.get("/api/owner/plans", auth, ownerOnly, asyncRoute(async (req,res) => res.json(await all("SELECT * FROM plans ORDER BY price"))));
app.post("/api/owner/plans", auth, ownerOnly, asyncRoute(async (req,res) => {
  const {name,duration_days,price,description=""}=req.body;
  if (!name || Number(duration_days)<1 || Number(price)<0) return res.status(400).json({error:"Enter valid plan details."});
  await run("INSERT INTO plans(name,duration_days,price,description) VALUES(?,?,?,?)",[name,Number(duration_days),Number(price),description]);
  res.json({ok:true});
}));
app.post("/api/owner/memberships", auth, ownerOnly, asyncRoute(async (req,res) => {
  const {user_id,plan_id,start_date}=req.body;
  const plan=await get("SELECT * FROM plans WHERE id=?",[plan_id]);
  const user=await get("SELECT id FROM users WHERE id=? AND role='client'",[user_id]);
  if(!plan||!user) return res.status(400).json({error:"Choose a valid client and plan."});
  const start=new Date(start_date || new Date().toISOString().slice(0,10));
  const end=new Date(start); end.setDate(end.getDate()+plan.duration_days);
  await run("INSERT INTO memberships(user_id,plan_id,start_date,end_date,amount) VALUES(?,?,?,?,?)",
    [user_id,plan_id,start.toISOString().slice(0,10),end.toISOString().slice(0,10),plan.price]);
  res.json({ok:true});
}));
app.post("/api/owner/payments", auth, ownerOnly, asyncRoute(async (req,res) => {
  const {user_id,amount,method="Cash",note=""}=req.body;
  if (!Number(user_id)||!(Number(amount)>0)) return res.status(400).json({error:"Enter a client and valid payment amount."});
  await run("INSERT INTO payments(user_id,amount,paid_on,method,note) VALUES(?,?,?,?,?)",
    [user_id,Number(amount),new Date().toISOString().slice(0,10),method,note]);
  res.json({ok:true});
}));
app.post("/api/owner/attendance", auth, ownerOnly, asyncRoute(async (req,res) => {
  const {user_id,method="manual"}=req.body;
  const user=await get("SELECT id FROM users WHERE id=? AND role='client'",[user_id]);
  if(!user) return res.status(404).json({error:"Client not found."});
  await run("INSERT INTO attendance(user_id,method) VALUES(?,?)",[user_id,method==="qr"?"qr":"manual"]);
  res.json({ok:true});
}));
app.post("/api/owner/achievements", auth, ownerOnly, asyncRoute(async (req,res) => {
  const {user_id,title,detail=""}=req.body;
  if(!user_id||!title) return res.status(400).json({error:"Choose a client and achievement title."});
  await run("INSERT INTO achievements(user_id,title,detail) VALUES(?,?,?)",[user_id,title,detail]);
  res.json({ok:true});
}));
app.get("/api/owner/reports.csv", auth, ownerOnly, asyncRoute(async (req,res) => {
  const rows=await all(`SELECT u.id,u.name,u.email,u.mobile,m.plan_id,m.start_date,m.end_date,m.amount,
    (SELECT COALESCE(SUM(amount),0) FROM payments WHERE user_id=u.id) AS paid,
    (SELECT COUNT(*) FROM attendance WHERE user_id=u.id) AS attendance_count
    FROM users u LEFT JOIN memberships m ON m.id=(SELECT id FROM memberships WHERE user_id=u.id ORDER BY id DESC LIMIT 1)
    WHERE u.role='client'`);
  const esc=v=>`"${String(v??"").replace(/"/g,'""')}"`;
  const csv=["Client ID,Name,Email,Mobile,Plan ID,Start Date,End Date,Fee,Total Paid,Due,Attendance",
    ...rows.map(r=>[r.id,r.name,r.email,r.mobile,r.plan_id,r.start_date,r.end_date,r.amount,r.paid,Math.max(0,Number(r.amount||0)-Number(r.paid||0)),r.attendance_count].map(esc).join(","))].join("\n");
  res.setHeader("Content-Type","text/csv"); res.setHeader("Content-Disposition",'attachment; filename="gym-report.csv"'); res.send(csv);
}));

app.use("/api", (err,req,res,next) => { console.error(err); res.status(500).json({error:"Something went wrong. Check the server terminal."}); });
app.get("*",(req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));

init().then(()=>app.listen(PORT,()=>console.log(`Gym portal running at http://localhost:${PORT}`)))
  .catch(err=>{console.error("Database startup failed:",err);process.exit(1);});
