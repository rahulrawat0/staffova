
// Show/hide password toggle (delegated; works for signup, login and admin forms)
document.addEventListener("click", function (e) {
  const btn = e.target.closest("[data-pw-toggle]");
  if (!btn) return;
  const input = document.getElementById(btn.getAttribute("data-pw-toggle"));
  if (!input) return;
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  btn.textContent = show ? "Hide" : "Show";
  btn.setAttribute("aria-pressed", String(show));
  btn.setAttribute("aria-label", show ? "Hide password" : "Show password");
  input.focus();
});
"use strict";
/* STAFFOVA — standalone client-side app.
   Backend: Supabase (REST/Auth via plain fetch) when config.js has
   supabaseUrl + supabaseAnonKey; otherwise localStorage mode. */
const CONFIG = window.STAFFOVA_CONFIG || {};
const DB = {
  get(k, d) { try { const v = localStorage.getItem("staffova_" + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { localStorage.setItem("staffova_" + k, JSON.stringify(v)); }
};
const PACKAGES = {
  Starter: { setup: 9999, monthly: 4999, blurb: "One agent, one core job, weekly deliverables." },
  Growth: { setup: 14999, monthly: 7999, blurb: "One agent, multiple jobs, faster turnaround, monthly strategy." },
  Pro: { setup: 19999, monthly: 11999, blurb: "Priority agent, complex workflows, daily support." }
};
const inr = n => "₹" + Number(n).toLocaleString("en-IN");
/* Read a numeric tool input, clamping it to a sane range and showing the
   corrected value back to the visitor (negative or impossible inputs used
   to produce nonsense results, e.g. a negative monthly saving). */
function readClamped(id, min, max) {
  const el = document.getElementById(id);
  let v = Number(el.value);
  if (!Number.isFinite(v)) v = min;
  const clamped = Math.min(max, Math.max(min, v));
  el.value = clamped;
  el.setAttribute("aria-invalid", String(clamped !== v));
  return clamped;
}
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/* Spam guard for public forms: honeypot field (bots fill it, humans never
   see it), a minimum fill time, and a per-browser cooldown. Returns true
   when the submission looks like spam and must be silently dropped. */
const PAGE_LOADED_AT = Date.now();
function spamGuard(form, honeypotId, cooldownKey, cooldownMs, minFillMs) {
  const hp = document.getElementById(honeypotId);
  if (hp && hp.value) return true;
  const renderedAt = Number(form.dataset.renderedAt || PAGE_LOADED_AT);
  if (Date.now() - renderedAt < minFillMs) return true;
  const last = Number(DB.get(cooldownKey, 0)) || 0;
  if (Date.now() - last < cooldownMs) return "cooldown";
  return false;
}
const markSubmitted = key => DB.set(key, Date.now());
async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}
const users = () => DB.get("users", []);
const saveUsers = u => DB.set("users", u);
const session = () => DB.get("session", null);
const currentUser = () => SB_ON ? SB_USER : (users().find(u => u.email === session()) || null);
function updateUser(email, patch) {
  const all = users(); const i = all.findIndex(u => u.email === email);
  if (i >= 0) { all[i] = Object.assign({}, all[i], patch); saveUsers(all); return all[i]; }
  return null;
}

/* ---------------- Supabase backend (plain fetch, no SDK) ---------------- */
const SB_URL = (CONFIG.supabaseUrl || "").replace(/\/$/, "");
const SB_KEY = CONFIG.supabaseAnonKey || "";
const SB_ON = Boolean(SB_URL && SB_KEY);
let SB_USER = null;      // assembled user object, same shape as local mode
let SB_ORDERS = [];      // current user's orders in display shape
const sbSession = () => DB.get("sb_session", null);
function sbHeaders(token, extra) {
  return Object.assign({ "apikey": SB_KEY, "Content-Type": "application/json",
    "Authorization": "Bearer " + (token || SB_KEY) }, extra || {});
}
async function sbFetch(path, opts) {
  opts = opts || {};
  let res;
  try {
    res = await fetch(SB_URL + path, { method: opts.method || "GET",
      headers: sbHeaders(opts.token, opts.headers), body: opts.body ? JSON.stringify(opts.body) : undefined });
  } catch (e) { throw new Error("Network problem. Check your connection and try again."); }
  const text = await res.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
  if (!res.ok) {
    const msg = (data && (data.msg || data.message || data.error_description || data.error)) || ("Request failed (" + res.status + ")");
    const err = new Error(msg); err.status = res.status; err.data = data; throw err;
  }
  return data;
}
const sbRest = (table, query, token) => sbFetch("/rest/v1/" + table + (query || ""), { token });
const sbInsert = (table, row, token) => sbFetch("/rest/v1/" + table, { method: "POST", token, body: row, headers: { "Prefer": "return=representation" } });
function mapOrder(o) {
  const d = o.data || {};
  return { id: d.display_id || o.id, email: SB_USER ? SB_USER.email : "", package: o.package,
    setup: d.setup || 0, monthly: d.monthly || 0, total: o.amount || 0,
    status: o.status === "demo" ? "Demo order confirmed (no money charged)" : o.status,
    createdAt: o.created_at, steps: d.steps || [], deliverable: d.deliverable || "" };
}
async function sbRefresh(sess) {
  const data = await sbFetch("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: sess.refresh_token } });
  const next = { access_token: data.access_token, refresh_token: data.refresh_token, user: data.user };
  DB.set("sb_session", next); return next;
}
async function sbLoadUser() {
  let sess = sbSession();
  if (!sess || !sess.access_token) { SB_USER = null; SB_ORDERS = []; return null; }
  try { return await sbLoadUserWith(sess); }
  catch (e) {
    if (e.status === 401 && sess.refresh_token) {
      try { sess = await sbRefresh(sess); return await sbLoadUserWith(sess); } catch (e2) { /* fall through */ }
    }
    DB.set("sb_session", null); SB_USER = null; SB_ORDERS = []; return null;
  }
}
async function sbLoadUserWith(sess) {
  const token = sess.access_token, uid = sess.user.id;
  let profiles = await sbRest("profiles", "?id=eq." + uid + "&select=*", token);
  if (!profiles.length) {
    // First login after email confirmation: create profile from pending/metadata.
    const pending = DB.get("sb_pending_profile", null) || {};
    const meta = sess.user.user_metadata || {};
    profiles = await sbInsert("profiles", { id: uid, email: sess.user.email,
      name: pending.name || meta.name || "", terms_accepted_at: pending.terms_accepted_at || meta.terms_accepted_at || null }, token);
    DB.set("sb_pending_profile", null);
  }
  const profile = profiles[0];
  const [apps, agents, msgs, orders] = await Promise.all([
    sbRest("applications", "?user_id=eq." + uid + "&select=*&order=created_at.desc&limit=1", token),
    sbRest("agents", "?user_id=eq." + uid + "&select=*&order=created_at.desc&limit=1", token),
    sbRest("messages", "?user_id=eq." + uid + "&select=*&order=created_at.asc", token),
    sbRest("orders", "?user_id=eq." + uid + "&select=*&order=created_at.desc", token)
  ]);
  SB_USER = { id: uid, name: profile.name || "", email: profile.email || sess.user.email,
    is_admin: Boolean(profile.is_admin), createdAt: profile.created_at,
    application: apps.length ? apps[0].data : null,
    agent: agents.length ? { name: agents[0].name, role: agents[0].role, createdAt: agents[0].created_at } : null,
    chat: msgs.map(m => ({ from: m.sender, text: m.body })) };
  SB_ORDERS = orders.map(mapOrder);
  return SB_USER;
}
const myOrders = () => SB_ON ? SB_ORDERS : DB.get("orders", []).filter(o => o.email === (currentUser() || {}).email);

/* ---------------- Blog data ---------------- */
const ARTICLES = [
  { id: "what-is-an-ai-agent", cat: "Guides", title: "What Is an AI Agent, Really?", mins: 5, body: ["An AI agent is software that works toward a goal, not just answers one question. You give it context about your business, your customers and your rules, and it plans steps, produces work, checks it and improves it.", "Think of the difference between a calculator and an employee. A calculator waits for exact input. A good employee understands the goal, asks only the questions that matter, and brings you finished work with suggestions.", "That is the STAFFOVA model: one application form captures your business once, then your custom agent uses that context in every task instead of starting from zero each time."] },
  { id: "ai-agent-vs-chatbot", cat: "Guides", title: "AI Agent vs Chatbot: The Practical Difference", mins: 4, body: ["A chatbot reacts. An agent acts. A chatbot can answer 'what are your prices?' An agent can notice that the same question keeps coming, draft a clearer pricing page, write follow-up messages and suggest an offer that removes the objection.", "For a small business, the value is not conversation for its own sake. The value is finished output: scripts, replies, plans, reports and checklists that move revenue or save hours.", "Choose a chatbot for simple FAQs. Choose an agent when you want outcomes."] },
  { id: "content-agent-playbook", cat: "Marketing", title: "The Content Agent Playbook for Small Brands", mins: 6, body: ["Most content fails because it starts with the post, not the buyer. A content agent starts with your offer, your audience's pain and the proof you can show.", "A strong weekly rhythm: one problem post, one proof post, one teaching post, one offer post. Every piece ends with one clear next step, not five.", "Your agent should also suggest better angles than the one you asked for. If a transformation story will sell more than a discount post, it should say so and explain why."] },
  { id: "support-agent-savings", cat: "Operations", title: "How a Support Agent Cuts Response Time", mins: 5, body: ["Support load is usually repetitive: pricing, timing, location, status, refunds. An agent trained on your policies can draft accurate replies in seconds, in your tone.", "The rule that keeps quality high: the agent drafts, a human approves anything sensitive. Speed goes up, risk stays controlled.", "Measure three numbers weekly: first-response time, resolution time and repeat questions. Repeat questions are product feedback in disguise."] },
  { id: "pricing-your-ai-staff", cat: "Business", title: "Pricing AI Staff: Setup vs Monthly, Explained", mins: 4, body: ["Setup pays for building your agent: your business context, workflows, tone, guardrails and testing. Monthly pays for running, improving and supporting it.", "Compare against the real alternative: hours of your own time, a freelancer, or a part-time hire. If an agent saves ten hours a week, the maths is usually easy.", "At STAFFOVA the final quote depends on your need. A single focused job costs less than a multi-workflow operation, and we quote before work starts."] },
  { id: "ai-output-review-checklist", cat: "Operations", title: "The 5-Minute AI Output Review Checklist", mins: 4, body: ["AI output is a strong draft, not a final truth. Before publishing or sending, check: facts and numbers, names and dates, promises you cannot keep, tone, and the call to action.", "Never publish prices, medical, legal or financial claims from any AI without verifying them yourself.", "Five minutes of review protects your brand and still keeps almost all of the speed benefit."] }
];

/* ---------------- Agent brain (rule-based) ---------------- */
function inferGoal(text, app) {
  const t = (text + " " + (app ? app.goal + " " + app.business + " " + app.tasks : "")).toLowerCase();
  if (/gym|fitness|member|workout/.test(t)) return "more gym memberships and trial bookings";
  if (/reel|instagram|content|video|youtube|social/.test(t)) return "more customers through consistent content that converts";
  if (/support|reply|customer|whatsapp|query|queries/.test(t)) return "faster customer replies and fewer missed leads";
  if (/sale|lead|order|shop|store|product/.test(t)) return "more sales and qualified leads";
  if (/report|data|excel|sheet|operation/.test(t)) return "cleaner operations and reliable reporting";
  return app && app.goal ? app.goal : "measurable business growth";
}
function recommendPackage(text, app) {
  const t = (text + " " + (app ? app.tasks + " " + app.budget : "")).toLowerCase();
  if (/daily|multiple|team|complex|everything|all/.test(t)) return "Pro";
  if (/content|support|sales|weekly|regular/.test(t)) return "Growth";
  return "Starter";
}
function agentReply(user, text) {
  const app = user.application || {};
  const lower = text.toLowerCase();
  if (/(generate|create|make).{0,30}(video|image|photo|picture|reel)|(ai video|ai image|video generate|image generate)/.test(lower)) {
    return "I do not generate AI videos or AI images. What I can do very well: edit your own recorded footage, write the script and shot list, plan hooks and captions, and give you an editing checklist so your video performs. Share your footage plan and I will structure the full edit.";
  }
  const goal = inferGoal(text, app);
  const pkg = recommendPackage(text, app);
  const p = PACKAGES[pkg];
  return [
    "Understood. Based on your application, your real goal looks like: " + goal + ".",
    "",
    "Here is how I would start:",
    "1. Fix the offer and the one clear next step for your customer.",
    "2. Produce the first deliverable this week and measure response.",
    "3. Double down on what works, cut what does not.",
    "",
    "My suggestions for even better results:",
    "• Lead with proof (results, reviews, before/after) instead of discounts — proof builds trust faster.",
    "• Add one low-risk first step (free trial, demo or checklist) so hesitant customers say yes.",
    "• Reply to every enquiry within minutes; speed is the cheapest conversion lever you have.",
    "",
    "Recommended package: " + pkg + " — " + inr(p.setup) + " setup + " + inr(p.monthly) + "/month. Final quote depends on your need.",
    "Tap Checkout to place a demo order and see how work tracking looks."
  ].join("\n");
}

/* ---------------- Views ---------------- */
const appEl = document.getElementById("app");
function authLinks() {
  const u = currentUser();
  document.getElementById("authLinks").innerHTML = u
    ? '<a href="#/dashboard">Dashboard</a> <a href="#/mywork">My Work</a> <a href="#" id="logoutLink">Logout</a>'
    : '<a href="#/login">Login</a> <a class="btn small" href="#/signup">Hire your AI staff</a>';
  const lo = document.getElementById("logoutLink");
  if (lo) lo.onclick = e => { e.preventDefault(); DB.set("session", null); DB.set("sb_session", null); SB_USER = null; SB_ORDERS = []; location.hash = "#/"; render(); };
}
function homeView() {
  const steps = [["Sign up", "Create your account in a minute."], ["Application form", "Tell us your business, goal and audience once."], ["Agent created", "Your custom agent is built around your context."], ["Chat your need", "Explain in plain words. It infers the rest."], ["Package quote", "Clear pricing based on your actual need."], ["Work starts", "Track steps and deliverables in My Work."]];
  const cases = [["Content & Social", "Scripts, hooks, captions and posting plans that sell, not just fill a feed."], ["Customer Support", "Fast, on-tone draft replies for WhatsApp, email and DMs."], ["Sales & Leads", "Follow-ups, offers and objection handling that close."], ["Operations", "Reports, checklists, SOPs and weekly summaries."]];
  appEl.innerHTML = `
  <section class="hero">
    <div><div class="eyebrow">Custom AI agents for business</div>
    <h1>Your AI workforce, <span style="color:var(--accent2)">on duty.</span></h1>
    <p class="lead">Hire your AI staff. One application form, one custom agent that understands your business, suggests better ways to win, and gets work done — without you explaining everything twice.</p>
    <div class="cta-row"><a class="btn" href="#/signup">Create my agent</a><a class="btn secondary" href="#/tools">Try free tools</a></div>
    <p class="small">No AI video or image generation. We edit your footage and build everything around it.</p></div>
    <div class="board" aria-label="Live agent work board">
      <div class="board-head"><strong>Agent Work Board</strong><span><span class="dot"></span> Live</span></div>
      <div class="task"><span>Content Agent — 7-day reel plan</span><span class="badge">Done</span></div>
      <div class="task"><span>Support Agent — 42 replies drafted</span><span class="badge">Done</span></div>
      <div class="task"><span>Sales Agent — follow-up sequence</span><span class="badge working">Working</span></div>
      <div class="task"><span>Ops Agent — weekly report</span><span class="badge working">Working</span></div>
      <div class="task"><span>Suggestion: add free-trial offer</span><span class="badge">New idea</span></div>
    </div>
  </section>
  <h2>How it works</h2><div class="grid">${steps.map((s, i) => `<div class="card"><div class="step-num">${i + 1}</div><h3>${s[0]}</h3><p>${s[1]}</p></div>`).join("")}</div>
  <h2>What your agent can do</h2><div class="grid">${cases.map(c => `<div class="card"><h3>${c[0]}</h3><p>${c[1]}</p></div>`).join("")}</div>
  <h2>Why not just hire or freelance?</h2>
  <table><tr><th></th><th>STAFFOVA agent</th><th>Freelancer</th><th>Full-time hire</th></tr>
  <tr><td>Availability</td><td>24×7</td><td>Project hours</td><td>Office hours</td></tr>
  <tr><td>Knows your business</td><td>Built from your application</td><td>Re-brief every task</td><td>After months</td></tr>
  <tr><td>Suggests better ideas</td><td>Every deliverable</td><td>Sometimes</td><td>Depends</td></tr>
  <tr><td>Cost</td><td>From ${inr(4999)}/month</td><td>Per project</td><td>Salary + overheads</td></tr></table>
  <h2>Pricing</h2><p class="lead">Final quote depends on your need. You approve the quote before work starts.</p>
  <div class="grid">${Object.entries(PACKAGES).map(([name, p]) => `<div class="card ${name === "Growth" ? "popular" : ""}"><h3>${name}</h3><div class="price">${inr(p.setup)} <small>setup</small></div><p>+ ${inr(p.monthly)}/month</p><p>${p.blurb}</p><a class="btn ${name === "Growth" ? "green" : ""}" href="#/signup">Start with ${name}</a></div>`).join("")}</div>
  <h2>Frequently asked questions</h2>
  ${[["Do I need technical knowledge?", "No. Fill one application form in plain words and chat with your agent like a team member."], ["Will it generate AI videos or images?", "No. STAFFOVA never generates AI video or images. We edit your own footage and provide scripts, shot lists and captions."], ["Is the output final?", "AI output is a strong draft. You review and approve before anything is published or sent. See our Terms."], ["How is pricing decided?", "Packages start at the prices above. Your final quote depends on your need and is confirmed before work starts."], ["Can I cancel?", "Yes. See the Refund & Cancellation policy for exact terms."]].map(f => `<details><summary>${f[0]}</summary><p>${f[1]}</p></details>`).join("")}`;
}
function blogView() {
  appEl.innerHTML = `<h1>Blog</h1><p class="lead">Practical guides on AI agents for real businesses.</p>
  <div class="filters"><input id="blogSearch" type="search" placeholder="Search articles..." aria-label="Search articles"><select id="blogCat" aria-label="Filter articles by category"><option value="">All categories</option>${[...new Set(ARTICLES.map(a => a.cat))].map(c => `<option>${c}</option>`).join("")}</select></div>
  <div class="grid" id="blogGrid"></div>`;
  const draw = () => {
    const q = document.getElementById("blogSearch").value.toLowerCase();
    const cat = document.getElementById("blogCat").value;
    const list = ARTICLES.filter(a => (!cat || a.cat === cat) && (a.title + a.body.join(" ")).toLowerCase().includes(q));
    document.getElementById("blogGrid").innerHTML = list.length ? list.map(a => `<div class="card"><span class="badge">${a.cat}</span><h3><a href="#/blog/${a.id}">${a.title}</a></h3><p>${a.body[0].slice(0, 130)}...</p><p class="small">${a.mins} min read</p></div>`).join("") : "<p>No articles match your search.</p>";
  };
  document.getElementById("blogSearch").oninput = draw;
  document.getElementById("blogCat").onchange = draw;
  draw();
}
function articleView(id) {
  const a = ARTICLES.find(x => x.id === id);
  if (!a) { appEl.innerHTML = "<h1>Article not found</h1><p><a href='#/blog'>Back to blog</a></p>"; return; }
  appEl.innerHTML = `<article class="article"><span class="badge">${a.cat}</span><h1>${a.title}</h1><p class="small">${a.mins} min read</p>${a.body.map(p => `<p>${p}</p>`).join("")}<p><a class="btn" href="#/signup">Build my agent</a></p></article>`;
}
function toolsView() {
  appEl.innerHTML = `<h1>Free Tools</h1><p class="lead">Three quick calculators. No signup needed.</p>
  <div class="grid">
   <div class="card"><h3>Savings Calculator</h3>
    <div class="field"><label for="svHours">Hours/week spent on repetitive work</label><input type="number" inputmode="decimal" id="svHours" value="10" min="0" max="168" step="0.5"></div>
    <div class="field"><label for="svRate">Your time value (₹/hour)</label><input type="number" inputmode="decimal" id="svRate" value="500" min="0" max="100000" step="50"></div>
    <button class="btn" id="svBtn">Calculate</button><p id="svOut" class="ok" role="status" aria-live="polite"></p></div>
   <div class="card"><h3>Agent Finder Quiz</h3>
    <div class="field"><label for="afNeed">What eats most of your time?</label><select id="afNeed"><option value="Content Agent">Content & social media</option><option value="Support Agent">Customer replies</option><option value="Sales Agent">Leads & follow-ups</option><option value="Operations Agent">Reports & admin</option></select></div>
    <div class="field"><label for="afFreq">How often?</label><select id="afFreq"><option>Daily</option><option>Weekly</option><option>Monthly</option></select></div>
    <button class="btn" id="afBtn">Find my agent</button><p id="afOut" class="ok" role="status" aria-live="polite"></p></div>
   <div class="card"><h3>Package Estimator</h3>
    <div class="field"><label for="peJobs">Number of jobs for your agent</label><input type="number" inputmode="numeric" id="peJobs" value="2" min="1" max="10" step="1"></div>
    <div class="field"><label for="peSpeed">Turnaround</label><select id="peSpeed"><option value="0">Standard</option><option value="1">Fast</option><option value="2">Priority</option></select></div>
    <button class="btn" id="peBtn">Estimate</button><p id="peOut" class="ok" role="status" aria-live="polite"></p></div>
  </div>`;
  document.getElementById("svBtn").onclick = () => {
    const h = readClamped("svHours", 0, 168), r = readClamped("svRate", 0, 100000);
    const out = document.getElementById("svOut");
    if (h <= 0 || r <= 0) { out.textContent = "Enter hours per week and a time value above 0 to see your estimate."; return; }
    const monthly = h * r * 4.33;
    out.textContent = "You spend about " + inr(Math.round(monthly)) + "/month of time on this. An agent from " + inr(4999) + "/month could return most of it.";
  };
  document.getElementById("afBtn").onclick = () => {
    const need = document.getElementById("afNeed").value, freq = document.getElementById("afFreq").value;
    const pkg = freq === "Daily" ? "Growth" : "Starter";
    document.getElementById("afOut").innerHTML = "You need a <strong>" + need + "</strong>. Suggested package: <strong>" + pkg + "</strong> (" + inr(PACKAGES[pkg].setup) + " setup + " + inr(PACKAGES[pkg].monthly) + "/month). <a href='#/signup'>Create it</a>";
  };
  document.getElementById("peBtn").onclick = () => {
    const jobs = Math.round(readClamped("peJobs", 1, 10)), speed = +document.getElementById("peSpeed").value;
    document.getElementById("peJobs").value = jobs;
    const pkg = jobs >= 4 || speed === 2 ? "Pro" : jobs >= 2 || speed === 1 ? "Growth" : "Starter";
    document.getElementById("peOut").textContent = "Estimated package: " + pkg + " — " + inr(PACKAGES[pkg].setup) + " setup + " + inr(PACKAGES[pkg].monthly) + "/month. Final quote depends on your need.";
  };
  [["svHours", "svBtn"], ["svRate", "svBtn"], ["peJobs", "peBtn"]].forEach(([inputId, btnId]) => {
    const input = document.getElementById(inputId);
    input.addEventListener("input", () => input.removeAttribute("aria-invalid"));
    input.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); document.getElementById(btnId).click(); } });
  });
}
function aboutView() {
  appEl.innerHTML = `<div class="article"><h1>About STAFFOVA</h1>
  <p>STAFFOVA builds custom AI agents for businesses that cannot hire a full team for every job. You fill one application form; we build an agent around your business, your customers and your goals.</p>
  <p>Our agents are designed to understand quickly, ask little, and proactively suggest better ways to get you a better result — not just do exactly what was typed.</p>
  <p>One clear boundary: STAFFOVA never generates AI videos or AI images. We edit your own footage and build scripts, plans and systems around it.</p>
  <p><a class="btn" href="#/signup">Hire your AI staff</a></p></div>`;
}
function contactView() {
  appEl.innerHTML = `<div class="form-card"><h1>Contact us</h1>
  <form id="contactForm">
   <div class="field"><label for="ctName">Name</label><input id="ctName" autocomplete="name" required></div>
   <div class="field"><label for="ctEmail">Email</label><input type="email" id="ctEmail" autocomplete="email" required></div>
   <div class="field"><label for="ctMsg">Message</label><textarea id="ctMsg" rows="5" maxlength="2000" required></textarea></div>
   <div style="position:absolute;left:-9999px" aria-hidden="true"><label>Company website<input id="ctWebsite" name="website" tabindex="-1" autocomplete="off"></label></div>
   <button class="btn" type="submit">Send message</button><p id="ctOut" role="status" aria-live="polite"></p>
   ${CONFIG.contactEmail ? `<p class="small">Prefer email? Write to <a href="mailto:${esc(CONFIG.contactEmail)}">${esc(CONFIG.contactEmail)}</a>.</p>` : ""}
  </form></div>`;
  document.getElementById("contactForm").dataset.renderedAt = Date.now();
  document.getElementById("contactForm").onsubmit = async e => {
    e.preventDefault();
    const out = document.getElementById("ctOut");
    const guard = spamGuard(e.target, "ctWebsite", "last_contact_at", 60000, 3000);
    if (guard === true) { out.innerHTML = '<span class="ok">Message sent. We will reply soon.</span>'; e.target.reset(); return; }
    if (guard === "cooldown") { out.innerHTML = '<span class="error">You just sent a message. Please wait a minute before sending another.</span>'; return; }
    const lead = { name: ctName.value.trim().slice(0, 100), email: ctEmail.value.trim().slice(0, 200), message: ctMsg.value.trim().slice(0, 2000) };
    if ((lead.message.match(/https?:\/\//g) || []).length > 3) { out.innerHTML = '<span class="error">Too many links in the message. Please remove some and try again.</span>'; return; }
    try {
      if (SB_ON) await sbInsert("leads", lead, (sbSession() || {}).access_token);
      else { const leads = DB.get("leads", []); leads.push(Object.assign({ at: new Date().toISOString() }, lead)); DB.set("leads", leads); }
      markSubmitted("last_contact_at");
      out.innerHTML = '<span class="ok">Message sent. We will reply soon. If urgent, email us directly using the link below.</span>';
      e.target.reset();
    } catch (err) { out.innerHTML = '<span class="error">' + esc(err.message) + ' Your message is still in the form — please try again.</span>'; }
  };
}
const LEGAL = {
  terms: ["Terms & Conditions", [
    "1. Service. STAFFOVA provides custom AI agents and related digital services. By creating an account or placing an order you accept these Terms.",
    "2. AI output is a draft. All AI-generated output is a draft that you must review, verify and approve before publishing, sending or relying on it. You are solely responsible for final content and decisions.",
    "3. No result guarantees. We do not guarantee sales, leads, revenue, rankings, reach or any specific business result. Examples and estimates are illustrative only.",
    "4. No AI video/image generation. STAFFOVA does not generate AI videos or AI images. Video services are limited to editing footage you provide, plus scripts and shot lists.",
    "5. Your responsibilities. You confirm you have rights to all material you provide, your instructions are lawful, and you will not use the service for spam, deception, or illegal activity.",
    "6. Fees. Setup and monthly fees are quoted before work starts. Final quote depends on your need. Taxes, if applicable, are extra.",
    "7. Liability cap. To the maximum extent permitted by law, our total liability is capped at the fees you paid us in the three (3) months before the claim. We are not liable for indirect, incidental or consequential losses, including lost profits.",
    "8. Indemnity. You agree to indemnify and hold STAFFOVA harmless from claims arising from your content, your use of output, or your breach of these Terms.",
    "9. Suspension. We may suspend or terminate accounts that misuse the service or violate these Terms.",
    "10. Governing law. These Terms are governed by the laws of India. Courts at Delhi have jurisdiction, and disputes will first be attempted to be resolved by arbitration seated in Delhi.",
    "11. Changes. We may update these Terms; continued use after an update means acceptance."
  ]],
  privacy: ["Privacy Policy", [
    "We collect account details (name, email), your application form answers, chat messages, orders and contact messages, only to provide and improve the service.",
    "Passwords are never stored in plain text. Account passwords are handled by our authentication provider and are not visible to us; only in local/demo mode is a SHA-256 hash kept in your browser storage on your device.",
    "We do not sell personal data. We share data only with service providers needed to run STAFFOVA, or where law requires.",
    "Under India's Digital Personal Data Protection Act, 2023, you may request access, correction or erasure of your personal data by contacting us. We will respond within a reasonable time.",
    "We retain data only as long as needed for the service, legal compliance and dispute resolution.",
    "Contact us via the Contact page for any privacy request."
  ], "2 January 2027"],
  refund: ["Refund & Cancellation", [
    "Setup fees cover agent design and build work that begins after order confirmation; once build work has started, setup fees are non-refundable except where we fail to deliver the agreed agent.",
    "Monthly fees may be cancelled anytime; cancellation takes effect at the end of the current billing month and no partial-month refund is provided.",
    "If we cannot deliver an agreed deliverable, you may choose a rework or a refund of the fee paid for that undelivered item.",
    "Demo orders involve no payment and therefore no refund.",
    "Approved refunds are processed to the original payment method within 7–14 business days."
  ]],
  cookies: ["Cookie Policy", [
    "STAFFOVA uses browser local storage to keep you signed in and to save your account, application, chat and orders in local mode.",
    "We do not use advertising cookies. If analytics are added later, this policy will be updated and consent sought where required.",
    "You can clear site data in your browser at any time; doing so signs you out and deletes locally stored data."
  ]]
};
function legalView(key) {
  const [title, paras, updated] = LEGAL[key];
  appEl.innerHTML = `<div class="legal"><h1>${title}</h1><p class="small">Last updated: ${updated || "22 December 2026"}</p>${paras.map(p => `<p>${p}</p>`).join("")}</div>`;
}
function signupView() {
  appEl.innerHTML = `<div class="form-card"><h1>Create your account</h1>
  <form id="signupForm">
   <div class="field"><label for="suName">Full name</label><input id="suName" autocomplete="name" required></div>
   <div class="field"><label for="suEmail">Email</label><input type="email" id="suEmail" autocomplete="email" required></div>
   <div class="field"><label for="suPass">Password</label><span class="small">At least 6 characters.</span><input type="password" id="suPass" autocomplete="new-password" minlength="6" required><button type="button" class="pw-toggle" data-pw-toggle="suPass" aria-pressed="false" aria-label="Show password">Show</button></div>
   <label class="checkbox"><input type="checkbox" id="suAccept"> <span>I accept the <a href="#/terms" target="_blank" rel="noopener">Terms &amp; Conditions</a> and <a href="#/privacy" target="_blank" rel="noopener">Privacy Policy</a>.</span></label>
   <p class="error" id="suErr" role="alert" aria-live="assertive"></p><button class="btn" type="submit">Sign up</button>
   <p class="small">Already have an account? <a href="#/login">Login</a></p>
  </form></div>`;
  document.getElementById("signupForm").onsubmit = async e => {
    e.preventDefault();
    const err = document.getElementById("suErr");
    if (!document.getElementById("suAccept").checked) { err.textContent = "Please accept the Terms & Conditions and Privacy Policy to continue."; return; }
    const email = suEmail.value.trim().toLowerCase();
    const submitBtn = e.target.querySelector('button[type="submit"]');
    if (submitBtn.disabled) return;
    submitBtn.disabled = true; submitBtn.textContent = "Creating account...";
    if (SB_ON) {
      const name = suName.value.trim(), acceptedAt = new Date().toISOString();
      try {
        const data = await sbFetch("/auth/v1/signup", { method: "POST",
          body: { email, password: suPass.value, data: { name, terms_accepted_at: acceptedAt } } });
        DB.set("sb_pending_profile", { name, terms_accepted_at: acceptedAt });
        if (data.access_token && data.user) {
          DB.set("sb_session", { access_token: data.access_token, refresh_token: data.refresh_token, user: data.user });
          await sbLoadUser();
          location.hash = "#/application"; render();
        } else {
          submitBtn.disabled = false; submitBtn.textContent = "Sign up";
          err.innerHTML = '<span class="ok">Account created. Please check your email and confirm your account, then <a href="#/login">login</a> to continue.</span>';
        }
      } catch (e2) { submitBtn.disabled = false; submitBtn.textContent = "Sign up"; err.textContent = /already|registered|exists/i.test(e2.message) ? "An account with this email already exists. Please login." : e2.message; }
      return;
    }
    if (users().some(u => u.email === email)) { submitBtn.disabled = false; submitBtn.textContent = "Sign up"; err.textContent = "An account with this email already exists. Please login."; return; }
    const user = { name: suName.value.trim(), email, passHash: await sha256(suPass.value), acceptedAt: new Date().toISOString(), application: null, agent: null, chat: [], createdAt: new Date().toISOString() };
    const all = users(); all.push(user); saveUsers(all);
    DB.set("session", email);
    location.hash = "#/application";
  };
}
function loginView() {
  appEl.innerHTML = `<div class="form-card"><h1>Login</h1>
  <form id="loginForm">
   <div class="field"><label for="liEmail">Email</label><input type="email" id="liEmail" autocomplete="email" required></div>
   <div class="field"><label for="liPass">Password</label><input type="password" id="liPass" autocomplete="current-password" required><button type="button" class="pw-toggle" data-pw-toggle="liPass" aria-pressed="false" aria-label="Show password">Show</button></div>
   <p class="error" id="liErr" role="alert" aria-live="assertive"></p><button class="btn" type="submit">Login</button>
   <p class="small">New here? <a href="#/signup">Create an account</a></p>
  </form></div>`;
  document.getElementById("loginForm").onsubmit = async e => {
    e.preventDefault();
    const email = liEmail.value.trim().toLowerCase();
    const submitBtn = e.target.querySelector('button[type="submit"]');
    if (submitBtn.disabled) return;
    submitBtn.disabled = true; submitBtn.textContent = "Logging in...";
    if (SB_ON) {
      try {
        const data = await sbFetch("/auth/v1/token?grant_type=password", { method: "POST",
          body: { email, password: liPass.value } });
        DB.set("sb_session", { access_token: data.access_token, refresh_token: data.refresh_token, user: data.user });
        const me = await sbLoadUser();
        location.hash = me && me.application ? "#/dashboard" : "#/application"; render();
      } catch (e2) {
        submitBtn.disabled = false; submitBtn.textContent = "Login";
        document.getElementById("liErr").textContent = /confirm/i.test(e2.message)
          ? "Please confirm your email first — check your inbox for the confirmation link."
          : "Invalid email or password.";
      }
      return;
    }
    const u = users().find(x => x.email === email);
    if (!u || u.passHash !== await sha256(liPass.value)) { submitBtn.disabled = false; submitBtn.textContent = "Login"; document.getElementById("liErr").textContent = "Invalid email or password."; return; }
    DB.set("session", email);
    location.hash = u.application ? "#/dashboard" : "#/application";
  };
}
function applicationView() {
  const u = currentUser(); if (!u) { location.hash = "#/login"; return; }
  appEl.innerHTML = `<div class="form-card"><h1>Application form</h1>
  <p class="lead">One form. Your agent is built from this — answer in plain words.</p>
  <form id="appForm">
   ${[["business", "Your business / brand name"], ["industry", "Industry"], ["goal", "Main goal (e.g. more memberships, more orders)"], ["audience", "Who is your customer?"], ["tasks", "Tasks you want handled"], ["budget", "Monthly budget range"], ["timeline", "Timeline / urgency"], ["tone", "Tone you like (friendly, premium, bold...)"], ["links", "Website / social links (optional)"]].map(f => `<div class="field"><label for="ap_${f[0]}">${f[1]}</label><input id="ap_${f[0]}" ${f[0] === "business" ? 'autocomplete="organization"' : f[0] === "links" ? 'inputmode="url" autocomplete="url"' : ""} ${f[0] === "links" ? "" : "required"}></div>`).join("")}
   <div class="field"><label for="ap_notes">Anything else your agent must know?</label><textarea id="ap_notes" rows="3"></textarea></div>
   <button class="btn" type="submit">Create my agent</button>
  </form></div>`;
  document.getElementById("appForm").onsubmit = async e => {
    e.preventDefault();
    const submitBtn = e.target.querySelector('button[type="submit"]');
    if (submitBtn.disabled) return;
    submitBtn.disabled = true; submitBtn.textContent = "Creating your agent...";
    const app = {};
    ["business", "industry", "goal", "audience", "tasks", "budget", "timeline", "tone", "links", "notes"].forEach(k => app[k] = document.getElementById("ap_" + k).value.trim());
    const role = /content|reel|social|video/i.test(app.tasks) ? "Content Agent" : /support|reply|customer/i.test(app.tasks) ? "Support Agent" : /sale|lead/i.test(app.tasks) ? "Sales Agent" : "Operations Agent";
    const agent = { name: app.business.split(" ")[0] + " " + role, role, createdAt: new Date().toISOString() };
    const welcome = "Hello " + u.name.split(" ")[0] + ", I am your " + role + " for " + app.business + ". I have read your application. Your goal: " + app.goal + ". Tell me what you need first — in plain words, I will handle the rest and suggest better options where I see them.";
    if (SB_ON) {
      try {
        const token = sbSession().access_token;
        await sbInsert("applications", { user_id: u.id, data: app }, token);
        await sbInsert("agents", { user_id: u.id, name: agent.name, role: agent.role, data: {} }, token);
        await sbInsert("messages", { user_id: u.id, sender: "agent", body: welcome }, token);
        await sbLoadUser();
      } catch (err) { submitBtn.disabled = false; submitBtn.textContent = "Create my agent"; alert(err.message + " Your answers are still in the form — please try again."); return; }
    } else {
      updateUser(u.email, { application: app, agent, chat: [{ from: "agent", text: welcome }] });
    }
    location.hash = "#/chat";
  };
}
function dashboardView() {
  const u = currentUser(); if (!u) { location.hash = "#/login"; return; }
  if (!u.application) { location.hash = "#/application"; return; }
  const orders = myOrders();
  appEl.innerHTML = `<h1>Welcome, ${esc(u.name.split(" ")[0])}</h1>
  <div class="grid">
   <div class="card"><h3>Your agent</h3><p><strong>${esc(u.agent.name)}</strong><br>${esc(u.agent.role)} for ${esc(u.application.business)}</p><a class="btn" href="#/chat">Chat with agent</a></div>
   <div class="card"><h3>Your goal</h3><p>${esc(u.application.goal)}</p><p class="small">Audience: ${esc(u.application.audience)}</p></div>
   <div class="card"><h3>Orders</h3><p>${orders.length} order(s)</p><a class="btn secondary" href="#/mywork">View My Work</a></div>
  </div>`;
}
function chatView() {
  const u = currentUser(); if (!u) { location.hash = "#/login"; return; }
  if (!u.application) { location.hash = "#/application"; return; }
  appEl.innerHTML = `<h1>${esc(u.agent.name)}</h1><p class="lead">${esc(u.agent.role)} · on duty</p>
  <div class="chat-box" id="chatBox" role="log" aria-label="Chat with your agent" aria-live="polite"></div>
  <form class="chat-form" id="chatForm"><label class="sr-only" for="chatInput">Tell your agent what you need</label><input id="chatInput" placeholder="Tell your agent what you need..." autocomplete="off"><button class="btn" type="submit">Send</button></form>
  <p style="margin-top:16px"><a class="btn green" href="#/checkout">Checkout / demo order</a></p>`;
  const draw = () => {
    const box = document.getElementById("chatBox");
    box.innerHTML = currentUser().chat.map(m => `<div class="msg ${m.from}">${esc(m.text)}</div>`).join("");
    box.scrollTop = box.scrollHeight;
  };
  draw();
  document.getElementById("chatForm").onsubmit = async e => {
    e.preventDefault();
    const input = document.getElementById("chatInput");
    const sendBtn = e.target.querySelector('button[type="submit"]');
    const text = input.value.trim(); if (!text || sendBtn.disabled) return;
    sendBtn.disabled = true; sendBtn.textContent = "Sending...";
    const me = currentUser();
    const reply = agentReply(me, text);
    if (SB_ON) {
      try {
        const token = sbSession().access_token;
        await sbInsert("messages", { user_id: me.id, sender: "user", body: text }, token);
        await sbInsert("messages", { user_id: me.id, sender: "agent", body: reply }, token);
        me.chat = me.chat.concat([{ from: "user", text }, { from: "agent", text: reply }]);
      } catch (err) { sendBtn.disabled = false; sendBtn.textContent = "Send"; alert(err.message + " Your message was not sent — it is still in the box."); return; }
    } else {
      updateUser(me.email, { chat: me.chat.concat([{ from: "user", text }, { from: "agent", text: reply }]) });
    }
    input.value = "";
    sendBtn.disabled = false; sendBtn.textContent = "Send";
    draw();
    input.focus();
  };
}
function checkoutView() {
  const u = currentUser(); if (!u) { location.hash = "#/login"; return; }
  if (!u.application) { location.hash = "#/application"; return; }
  appEl.innerHTML = `<div class="form-card"><h1>Checkout</h1>
  <p><span class="badge demo">DEMO</span> <strong>Demo order — no money charged.</strong> Real payment will be enabled after payment gateway setup.</p>
  <form id="coForm">
   <div class="field"><label for="coPkg">Package</label><select id="coPkg">${Object.keys(PACKAGES).map(p => `<option>${p}</option>`).join("")}</select></div>
   <p id="coSummary" class="lead"></p>
   <label class="checkbox"><input type="checkbox" id="coAccept"> <span>I accept the <a href="#/terms" target="_blank" rel="noopener">Terms</a> and <a href="#/refund" target="_blank" rel="noopener">Refund Policy</a>.</span></label>
   <p class="error" id="coErr" role="alert" aria-live="assertive"></p>
   <button class="btn green" type="submit">Start demo order — no payment</button>
  </form></div>`;
  const summary = () => { const p = PACKAGES[document.getElementById("coPkg").value]; document.getElementById("coSummary").textContent = inr(p.setup) + " setup + " + inr(p.monthly) + "/month = " + inr(p.setup + p.monthly) + " first payment (demo). Final quote depends on your need."; };
  document.getElementById("coPkg").onchange = summary; summary();
  document.getElementById("coForm").onsubmit = async e => {
    e.preventDefault();
    const submitBtn = e.target.querySelector('button[type="submit"]');
    if (submitBtn.disabled) return;
    if (!document.getElementById("coAccept").checked) { document.getElementById("coErr").textContent = "Please accept the Terms and Refund Policy."; return; }
    submitBtn.disabled = true; submitBtn.textContent = "Placing demo order...";
    const pkg = document.getElementById("coPkg").value, p = PACKAGES[pkg];
    const order = { id: "STF-" + Date.now(), email: u.email, package: pkg, setup: p.setup, monthly: p.monthly, total: p.setup + p.monthly, status: "Demo order confirmed (no money charged)", createdAt: new Date().toISOString(), steps: ["Application received", "Agent built: " + u.agent.name, "First deliverable in preparation", "Review & approval by you"], deliverable: "First work plan for: " + u.application.goal };
    if (SB_ON) {
      try {
        const rows = await sbInsert("orders", { user_id: u.id, package: pkg, amount: order.total, status: "demo",
          data: { display_id: order.id, setup: p.setup, monthly: p.monthly, steps: order.steps, deliverable: order.deliverable } }, sbSession().access_token);
        SB_ORDERS = [mapOrder(rows[0])].concat(SB_ORDERS);
      } catch (err) { submitBtn.disabled = false; submitBtn.textContent = "Start demo order — no payment"; document.getElementById("coErr").textContent = err.message + " Please try again."; return; }
    } else {
      const orders = DB.get("orders", []); orders.push(order); DB.set("orders", orders);
    }
    location.hash = "#/mywork";
  };
}
function myWorkView() {
  const u = currentUser(); if (!u) { location.hash = "#/login"; return; }
  const orders = myOrders();
  appEl.innerHTML = `<h1>My Work</h1>` + (orders.length ? orders.map(o => `
   <div class="card" style="margin:16px 0"><h3>${esc(o.package)} package <span class="badge demo">DEMO</span></h3>
   <p class="small">Order ${esc(o.id)} · ${new Date(o.createdAt).toLocaleString("en-IN")} · ${esc(o.status)}</p>
   <p>Total (demo): <strong>${inr(o.total)}</strong> (${inr(o.setup)} setup + ${inr(o.monthly)}/month)</p>
   <div class="progress"><div style="width:50%"></div></div>
   <ol>${o.steps.map(s => `<li>${esc(s)}</li>`).join("")}</ol>
   <p><strong>Deliverable:</strong> ${esc(o.deliverable)}</p></div>`).join("")
   : `<p>No orders yet. Chat with your agent, then place a demo order.</p><p><a class="btn" href="#/chat">Chat with agent</a></p>`);
}
/* Admin — hidden route, no public link anywhere. Owner access is via the
   Supabase account flagged is_admin; there is no shared admin password. */
async function adminSbView() {
  const me = currentUser();
  if (!me) {
    appEl.innerHTML = `<div class="form-card"><h1>Owner Admin</h1>
    <p>Login with the owner account to open the dashboard.</p>
    <form id="adminLoginForm">
     <div class="field"><label for="adEmail">Email</label><input type="email" id="adEmail" autocomplete="email" required></div>
     <div class="field"><label for="adPass">Password</label><input type="password" id="adPass" autocomplete="current-password" required><button type="button" class="pw-toggle" data-pw-toggle="adPass" aria-pressed="false" aria-label="Show password">Show</button></div>
     <p class="error" id="adErr" role="alert" aria-live="assertive"></p><button class="btn" type="submit">Login</button></form></div>`;
    document.getElementById("adminLoginForm").onsubmit = async e => {
      e.preventDefault();
      try {
        const data = await sbFetch("/auth/v1/token?grant_type=password", { method: "POST",
          body: { email: adEmail.value.trim().toLowerCase(), password: adPass.value } });
        DB.set("sb_session", { access_token: data.access_token, refresh_token: data.refresh_token, user: data.user });
        await sbLoadUser(); render();
      } catch (err) { document.getElementById("adErr").textContent = "Invalid email or password."; }
    };
    return;
  }
  if (!me.is_admin) {
    appEl.innerHTML = `<div class="form-card"><h1>Owner Admin</h1>
    <p>This account (${esc(me.email)}) is not the owner account, so the dashboard cannot be opened.</p>
    <p class="small">Owner: sign up on this site with your email, then in Supabase Table Editor set <code>is_admin = true</code> on your row in the <code>profiles</code> table.</p></div>`;
    return;
  }
  appEl.innerHTML = "<h1>Owner Admin</h1><p>Loading...</p>";
  try {
    const token = sbSession().access_token;
    const [profiles, apps, agents, orders, leads, subs] = await Promise.all([
      sbRest("profiles", "?select=*&order=created_at.desc", token),
      sbRest("applications", "?select=*&order=created_at.desc", token),
      sbRest("agents", "?select=*&order=created_at.desc", token),
      sbRest("orders", "?select=*&order=created_at.desc", token),
      sbRest("leads", "?select=*&order=created_at.desc", token),
      sbRest("newsletter", "?select=*&order=created_at.desc", token)
    ]);
    const agentByUser = {}; agents.forEach(a => { if (!agentByUser[a.user_id]) agentByUser[a.user_id] = a; });
    const emailByUser = {}; profiles.forEach(pr => emailByUser[pr.id] = pr.email);
    const demoRevenue = orders.reduce((sum, o) => sum + (o.amount || 0), 0);
    const mrr = orders.reduce((sum, o) => sum + ((o.data || {}).monthly || 0), 0);
    appEl.innerHTML = `<h1>Owner Admin</h1>
    <div class="grid">
     <div class="card"><h3>${profiles.length}</h3><p>Customers</p></div>
     <div class="card"><h3>${apps.length}</h3><p>Applications</p></div>
     <div class="card"><h3>${orders.length}</h3><p>Orders (demo)</p></div>
     <div class="card"><h3>${inr(demoRevenue)}</h3><p>Demo revenue</p></div>
     <div class="card"><h3>${inr(mrr)}/mo</h3><p>Monthly recurring (demo)</p></div>
     <div class="card"><h3>${leads.length}</h3><p>Contact leads</p></div>
     <div class="card"><h3>${subs.length}</h3><p>Newsletter subscribers</p></div>
    </div>
    <p style="margin:20px 0"><button class="btn small" id="csvUsers">Export customers CSV</button>
    <button class="btn small secondary" id="csvOrders">Export orders CSV</button></p>
    <h2>Customers</h2><table><tr><th>Name</th><th>Email</th><th>Agent</th><th>Joined</th></tr>
    ${profiles.map(pr => `<tr><td>${esc(pr.name || "")}</td><td>${esc(pr.email || "")}</td><td>${agentByUser[pr.id] ? esc(agentByUser[pr.id].name) : "—"}</td><td>${pr.created_at ? new Date(pr.created_at).toLocaleDateString("en-IN") : ""}</td></tr>`).join("") || '<tr><td colspan="4">No customers yet</td></tr>'}</table>
    <h2>Orders</h2><table><tr><th>ID</th><th>Email</th><th>Package</th><th>Total</th><th>Status</th></tr>
    ${orders.map(o => `<tr><td>${esc((o.data || {}).display_id || o.id)}</td><td>${esc(emailByUser[o.user_id] || "")}</td><td>${esc(o.package || "")}</td><td>${inr(o.amount || 0)}</td><td>${esc(o.status || "")}</td></tr>`).join("") || '<tr><td colspan="5">No orders yet</td></tr>'}</table>
    <h2>Leads</h2>${leads.map(l => `<div class="card" style="margin:10px 0"><strong>${esc(l.name || "")}</strong> (${esc(l.email || "")})<p>${esc(l.message || "")}</p></div>`).join("") || "<p>No leads yet.</p>"}
    <h2>Newsletter</h2><p>${subs.map(x => esc(x.email)).join(", ") || "No subscribers yet."}</p>`;
    const download = (name, rows) => {
      const csv = rows.map(r => r.map(v => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"').join(",")).join("\n");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = name; a.click();
      URL.revokeObjectURL(a.href);
    };
    document.getElementById("csvUsers").onclick = () => download("staffova-customers.csv", [["name", "email", "agent", "joined"]].concat(profiles.map(pr => [pr.name || "", pr.email || "", agentByUser[pr.id] ? agentByUser[pr.id].name : "", pr.created_at || ""])));
    document.getElementById("csvOrders").onclick = () => download("staffova-orders.csv", [["id", "email", "package", "total", "status", "created"]].concat(orders.map(o => [(o.data || {}).display_id || o.id, emailByUser[o.user_id] || "", o.package || "", o.amount || 0, o.status || "", o.created_at || ""])));
  } catch (err) {
    appEl.innerHTML = `<h1>Owner Admin</h1><p class="error">${esc(err.message)}</p><p><a href="#/admin">Try again</a></p>`;
  }
}
function adminView() {
  if (SB_ON) { adminSbView(); return; }
  appEl.innerHTML = `<div class="form-card"><h1>Owner Admin</h1>
  <p>Admin needs the live backend. Please try again shortly.</p></div>`;
}

/* ---------------- Router ---------------- */
/* Per-route tab title + meta description, so shared/bookmarked pages and
   browser tabs say where you are instead of always showing the home title. */
const ROUTE_META = {
  "": ["STAFFOVA — Your AI workforce, on duty", "STAFFOVA builds custom AI agents for your business. Hire your AI staff for content, support, sales, operations and more."],
  blog: ["Blog — STAFFOVA", "Practical guides on AI agents for real businesses: content, support, sales and operations."],
  tools: ["Free Tools — STAFFOVA", "Three quick calculators for planning your AI staff. No signup needed."],
  about: ["About — STAFFOVA", "STAFFOVA builds custom AI agents around your business, your customers and your goals."],
  contact: ["Contact — STAFFOVA", "Talk to STAFFOVA about a custom AI agent for your business."],
  terms: ["Terms & Conditions — STAFFOVA", "Terms and conditions for STAFFOVA custom AI agent services."],
  privacy: ["Privacy Policy — STAFFOVA", "How STAFFOVA handles your account and business data."],
  refund: ["Refund & Cancellation — STAFFOVA", "Refund and cancellation policy for STAFFOVA services."],
  cookies: ["Cookie Policy — STAFFOVA", "How STAFFOVA uses cookies and local storage."],
  signup: ["Create your account — STAFFOVA", "Create your STAFFOVA account and build your custom AI agent."],
  login: ["Login — STAFFOVA", "Login to your STAFFOVA account to manage your AI agent."],
  application: ["Application form — STAFFOVA", "Tell STAFFOVA about your business so your custom AI agent can be built."],
  dashboard: ["Dashboard — STAFFOVA", "Your STAFFOVA dashboard: agent status and next steps."],
  chat: ["Chat with your agent — STAFFOVA", "Chat with your STAFFOVA agent and describe exactly what you need."],
  checkout: ["Checkout — STAFFOVA", "Review your STAFFOVA package and place your order."],
  mywork: ["My Work — STAFFOVA", "Track your STAFFOVA orders and deliverables."],
  admin: ["Owner Admin — STAFFOVA", "STAFFOVA owner administration."]
};
function setRouteMeta(page, param) {
  let meta = ROUTE_META[page];
  if (page === "blog" && param) {
    const a = ARTICLES.find(x => x.id === param);
    if (a) meta = [a.title + " — STAFFOVA Blog", a.body[0].slice(0, 155)];
  }
  if (!meta) meta = ["Page not found — STAFFOVA", ROUTE_META[""][1]];
  document.title = meta[0];
  const desc = document.querySelector('meta[name="description"]');
  if (desc) desc.setAttribute("content", meta[1]);
}
function render(moveFocus) {
  authLinks();
  document.getElementById("mainNav").classList.remove("open");
  const navToggle = document.getElementById("navToggle");
  navToggle.setAttribute("aria-expanded", "false");
  navToggle.setAttribute("aria-label", "Open menu");
  const hash = location.hash.replace(/^#\/?/, "");
  const [page, param] = hash.split("/");
  setRouteMeta(page, param);
  requestAnimationFrame(() => { window.scrollTo({top:0,left:0,behavior:'instant'}); document.documentElement.scrollTop = 0; document.body.scrollTop = 0; });
  if (!page) homeView();
  else if (page === "blog" && param) articleView(param);
  else if (page === "blog") blogView();
  else if (page === "tools") toolsView();
  else if (page === "about") aboutView();
  else if (page === "contact") contactView();
  else if (LEGAL[page]) legalView(page);
  else if (page === "signup") signupView();
  else if (page === "login") loginView();
  else if (page === "application") applicationView();
  else if (page === "dashboard") dashboardView();
  else if (page === "chat") chatView();
  else if (page === "checkout") checkoutView();
  else if (page === "mywork") myWorkView();
  else if (page === "admin") adminView();
  else appEl.innerHTML = "<h1>Page not found</h1><p><a href='#/'>Go home</a></p>";
  /* SPA route change: move keyboard/screen-reader focus to the new page
     (main has tabindex="-1"); not on first load, so we never steal focus. */
  if (moveFocus) appEl.focus({ preventScroll: true });
}
document.getElementById("navToggle").onclick = () => { const nav = document.getElementById("mainNav"); const open = nav.classList.toggle("open"); const t = document.getElementById("navToggle"); t.setAttribute("aria-expanded", open ? "true" : "false"); t.setAttribute("aria-label", open ? "Close menu" : "Open menu"); };
document.getElementById("newsletterForm").onsubmit = async e => {
  e.preventDefault();
  const email = document.getElementById("newsletterEmail").value.trim().toLowerCase().slice(0, 200);
  const msg = document.getElementById("newsletterMsg");
  const guard = spamGuard(e.target, "newsletterWebsite", "last_newsletter_at", 60000, 2000);
  if (guard === true) { msg.textContent = "Subscribed. Welcome aboard."; e.target.reset(); return; }
  if (guard === "cooldown") { msg.textContent = "You just subscribed. Please wait a minute before trying again."; return; }
  try {
    if (SB_ON) {
      try { await sbInsert("newsletter", { email }, (sbSession() || {}).access_token); }
      catch (err) { if (err.status !== 409) throw err; /* already subscribed */ }
    } else {
      const subs = DB.get("newsletter", []);
      if (!subs.includes(email)) { subs.push(email); DB.set("newsletter", subs); }
    }
    markSubmitted("last_newsletter_at");
    msg.textContent = "Subscribed. Welcome aboard.";
    e.target.reset();
  } catch (err) { msg.textContent = err.message + " Please try again."; }
};
window.addEventListener("hashchange", () => render(true));
document.querySelectorAll(".site-footer a[href^='#/']").forEach(a => {
  a.addEventListener("click", e => {
    e.preventDefault();
    const target = a.getAttribute("href");
    if (location.hash === target) { render(); }
    else { location.hash = target; }
    setTimeout(() => { window.scrollTo({top:0,left:0,behavior:'instant'}); document.documentElement.scrollTop = 0; }, 50);
  });
});
const copyrightYear = document.getElementById("copyrightYear");
if (copyrightYear) copyrightYear.textContent = new Date().getFullYear();
(async () => { if (SB_ON) { try { await sbLoadUser(); } catch (e) { /* stay logged out */ } } render(); })();
