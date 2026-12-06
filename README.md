# @clarion-app/plaid-integration-frontend

The screens for `@clarion-app/plaid-integration`: link your banks and credit cards through [Plaid](https://plaid.com), then browse the transactions your Clarion node has downloaded. The backend half, which does the downloading and storage, lives in `plaid-integration-backend`.

## Screens

They appear under the **Finances** menu, declared in `package.json` under `customFields.clarion`:

| Route | Menu entry | What it does |
|---|---|---|
| `/clarion-app/plaid-integration/transactions` | Transactions | Lists downloaded transactions newest first: date, description, merchant (with the merchant's logo), account, category, a pending badge, a payment channel tag (Online, In store, Other) and the amount in the row's own currency. Filter by account, date range, amount range (by size, so a $30 charge and a $30 refund both match 20–50), payment channel and search over description and merchant. Filters are kept in the URL. Clicking a row (or Enter or Space on it) opens its detail: time and authorization time in the browser's time zone, channel, account owner, check number, merchant website, category confidence, location and coordinates as text, counterparties, payment references and the bank's original description. The detail's header shows the same logo. Only values Plaid supplied are shown; there is no map, and nothing is loaded from Plaid or any other outside address: logos come from the node itself (see below). Websites become links only when the address is a plain host or an `http(s)` URL. |
| `/clarion-app/plaid-integration/links` | Linked accounts | Each linked institution, with its logo, and its accounts, masked numbers, balances and last update. Credit accounts with a known limit also show the limit and the utilisation the server computed (not capped, so it can exceed 100%). Lets you link a new institution, run **Refresh now**, **Repair** a link that needs attention, **Update accounts** to change which accounts a link shares, and **Remove link**, choosing to keep or delete its downloaded transactions. Each link also shows its connection health: when Clarion last downloaded from Plaid and, separately, when Plaid last updated from your bank (or "Not known yet"), whether Plaid's latest bank update failed, a **Stale** tag, when Clarion last checked with Plaid, the access expiry date with a warning and a **Repair** button from 7 days before it, "Repaired. Clarion has not yet confirmed the new expiry date with Plaid." after a repair, and the institution's website, whether it signs in on its own site, Plaid's dated report on it and a "Plaid reports problems at this institution" tag. **Fetch from bank** (beside Refresh now; Plaid bills it per request) asks the node to have Plaid fetch the link's newest transactions from the bank now and shows "Fetching from the bank…" (distinct from "Downloading…") until it ends with "new transactions found", "the bank had nothing new", "no confirmed result", "stopped before a result" or the server's sentence. Each account shows where its balance comes from ("Cached · Plaid last updated …" or a **Real-time** tag with the time it was read) and offers **Real-time balance** (also billed per request), with "Reading from the bank…" while it runs. When an action is not offered, or a request is refused, the server's sentence is shown with "You can ask again at …" when it says when; a timer refetches the links when an in-progress action's bound passes, so nothing stays "in progress". Every value comes from the server; nothing is fetched from Plaid. |
| `/clarion-app/plaid-integration/settings` | Plaid settings | Enter your own Plaid `client_id` and `secret` and choose sandbox or production. The secret is never shown again: the screen says "A secret is stored", and a blank field keeps the current one. |
| `/clarion-app/plaid-integration/oauth-return` | (none) | Where banks that use their own login page send you back. It resumes the Plaid Link session that was in progress, whether you were linking, repairing or updating accounts. |

## How it works

- **API.** Requests go through the RTK Query slice `plaidIntegrationApi`, at `reducerPath: 'clarion-app-plaid-integration-api'`. It uses `createBaseQuery` from `@clarion-app/frontend-base` with the route prefix `/api/clarion-app/plaid-integration`. The slice is listed in `customFields.clarion.api`, so the host store mounts it.
- **Logos.** `components/Logo.tsx` draws a plain `<img>` aimed at the node's `GET /api/clarion-app/plaid-integration/logos/{logo_id}` (24 px in the transaction list, 40 px in the detail and on each link). The same HttpOnly sign-in cookie as the API calls authenticates it. An address is built only from a `logo_id` that is a UUID, so no outside address can reach the page. A missing logo, or one that fails to load, shows an inline neutral placeholder of the same size, which makes no request. Logos are decorative: the name is always shown beside them.
- **Plaid Link.** Uses `react-plaid-link`. The backend creates every link token, and the browser only ever holds the short-lived link token and the one-time public token. Access tokens never reach the browser.
- **OAuth banks.** Before Plaid Link opens, the link token and the flow (`link`, `repair` or `accounts`) are saved to `sessionStorage`, so `/oauth-return` can resume. They are cleared when Link finishes or closes. To use production OAuth institutions, register `https://<your-node>/clarion-app/plaid-integration/oauth-return` as a redirect URI in the Plaid dashboard and enter the same URI in Plaid settings.
- **Live updates.** `plaidRealtime.ts`, imported for its side effect from `index.ts`, registers handlers for the backend's `PlaidItemStatusChanged` and `PlaidAccountChanged` broadcasts on the user's private channel. The first updates a link's status (including its fetch from the bank) in place, and fetches links and transactions again when a download finishes or a link is disconnected; the second replaces one account (its balance, label and real-time reading) in place, or fetches the links again when that account is not on screen.
- **Money.** Amounts arrive as decimal strings and are formatted with `Intl.NumberFormat` in the row's currency. They are never parsed into a JavaScript number, and amounts in different currencies are never added together. Money going out is shown as `−$42.15` and money coming in as `+$10.00`.

## Development

`@clarion-app/frontend-base` is not on the npm registry, so plain `npm install` fails. Link it from the monorepo checkout instead:

```sh
npm install --no-save --legacy-peer-deps ../../frontend-base
npm run build   # tsc → dist/
npm test        # vitest (jsdom)
```

The tests include:
- a `*.route.test.tsx` per route, which renders each screen the way the manifest does, with no props;
- `manifest.test.ts`, which checks the routes, the menu and the api list against the exports;
- `secretContainment.test.tsx`, which checks that a saved secret appears nowhere in the DOM, any input or the store.
