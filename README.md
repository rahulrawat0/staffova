# STAFFOVA

**Your AI workforce, on duty.** Custom AI agents for business.

Standalone static website — no build step, no server code. Deployable on GitHub Pages
at `https://rahulrawat0.github.io/staffova/` (all paths are relative, works from a subpath).

## Files

- `index.html` — page shell, SEO/OG meta tags
- `styles.css` — premium dark theme, responsive
- `app.js` — hash-routing SPA: home, blog, tools, legal, signup/login,
  application form, agent chat, demo checkout, My Work, hidden admin
- `config.js` — backend configuration (see below)
- `404.html` — redirects unknown paths back to the SPA
- `robots.txt`, `sitemap.xml`, `.nojekyll`

## How it works now (local mode)

All data (accounts, applications, chats, orders, leads, newsletter) is stored in the
visitor's browser `localStorage`. Passwords are stored only as SHA-256 hashes.
Checkout is a clearly labelled **demo order — no money charged**.

Important limitation: because data lives in each visitor's browser, the owner Admin
dashboard only sees data created in that same browser. Real multi-customer operation
needs the backend below.

## Backend: Supabase (real customers)

The site has two modes, decided by `config.js`:

- **Supabase mode** — `supabaseUrl` + `supabaseAnonKey` filled in: real accounts
  (Supabase Auth), applications, agents, chat messages, demo orders, contact
  leads and newsletter are stored in Supabase tables. Customers see only their
  own rows (row-level security); the owner Admin sees everything.
- **Local mode** — keys empty: everything stays in the visitor's browser
  `localStorage`, exactly as before. Good for demos only.

### Setup (one time)

1. Create a free project at supabase.com.
2. In the Supabase dashboard open **SQL Editor**, paste the whole of
   `supabase-schema.sql`, and run it once. This creates the tables
   (`profiles`, `applications`, `agents`, `messages`, `orders`, `leads`,
   `newsletter`) with row-level security.
3. In **Project Settings → API**, copy the **Project URL** and the
   **anon public** key into `config.js`:

```js
window.STAFFOVA_CONFIG = {
  supabaseUrl: "https://YOUR-PROJECT.supabase.co",
  supabaseAnonKey: "YOUR-ANON-PUBLIC-KEY",
  contactEmail: "you@yourdomain.com"
};
```

Never put the `service_role` secret key in frontend code — only the anon
public key, which is safe with row-level security enabled.

4. Optional: in **Authentication → Providers → Email**, you can turn off
   "Confirm email" for instant signup. If it stays on, new customers must
   click the confirmation link in their inbox before logging in (the site
   tells them this).
5. Push the updated `config.js` (and `app.js`) to GitHub; Pages redeploys.

### Make yourself the owner/admin

1. Open the live site and **sign up with your own email** like a customer.
2. In Supabase dashboard → **Table Editor → profiles**, find your row and set
   `is_admin` to `true`.
3. Log in on the site and open `#/admin` — you will see all customers,
   applications, orders, leads and newsletter subscribers, with CSV export.

Customers who are not admin cannot open the dashboard, and there is still no
public link to `#/admin` anywhere on the site.

### Payments

Checkout is still a clearly labelled **demo order — no money charged**, saved
with status `demo`. Real payments need a gateway (e.g. Razorpay with KYC and
keys) wired in later; do not charge customers until that is done and the
Terms have had a lawyer review.

## Admin (local mode only)

Hidden route: `#/admin` (no public link anywhere on the site). In Supabase
mode the dashboard uses your owner login above instead of this password.

**Default admin password: `staffova-admin` — CHANGE THIS before real use.**
To change it: compute the SHA-256 hash of your new password and replace
`ADMIN_PASS_HASH` in `app.js`. Example:

```bash
printf %s "your-new-password" | sha256sum
```

Note: a client-side password gate is only a soft lock; it only applies to
local/demo mode.

## Rules baked in

- English-only website.
- STAFFOVA never offers AI video or AI image generation — video editing of
  customer footage only. The agent chat refuses generation requests.
- AI output is a draft the customer must review (Terms & Conditions).
