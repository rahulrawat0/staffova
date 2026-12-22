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

## Connecting a real backend

Edit `config.js`:

```js
window.STAFFOVA_CONFIG = {
  supabaseUrl: "https://YOUR-PROJECT.supabase.co",
  supabaseAnonKey: "YOUR-ANON-KEY",
  contactEmail: "you@yourdomain.com"
};
```

Then replace the `DB` localStorage layer in `app.js` with Supabase Auth + tables
(users, applications, chats, orders, leads) and add a payment gateway
(e.g. Razorpay) for real checkout. Never put secret/service keys in frontend code —
only the public anon key with row-level security enabled.

## Admin

Hidden route: `#/admin` (no public link anywhere on the site).

**Default admin password: `staffova-admin` — CHANGE THIS before real use.**
To change it: compute the SHA-256 hash of your new password and replace
`ADMIN_PASS_HASH` in `app.js`. Example:

```bash
printf %s "your-new-password" | sha256sum
```

Note: a client-side password gate is only a soft lock. Real protection requires the
backend above with proper owner authentication.

## Rules baked in

- English-only website.
- STAFFOVA never offers AI video or AI image generation — video editing of
  customer footage only. The agent chat refuses generation requests.
- AI output is a draft the customer must review (Terms & Conditions).
