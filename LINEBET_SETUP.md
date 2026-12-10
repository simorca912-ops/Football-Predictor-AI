# Manage Bet Codes API (server-side only; never use a VITE_ prefix)
# Create an API key from https://managebetcodes.app/dashboard/api
MANAGE_BET_CODES_API_KEY=

## Setup in Google AI Studio / Cloud Run

1. Create a separate Manage Bet Codes account and generate an API key from the dashboard above.
2. In the server environment secrets, add `MANAGE_BET_CODES_API_KEY` with that key.
3. Do not add it to `VITE_*` variables, source code, GitHub commits, or the browser.
4. Redeploy the server after saving the secret.
5. The Linebet button only books a strict six-pick slip from markets currently mapped in the backend: home win, away win, Over 2.5, and BTTS yes/no. If any event or market cannot be matched exactly, no partial code is created.
6. A returned code is shown only when the provider reports `verified: true` after loading the slip back. Creating a booking code does not place a stake or submit a bet.

The Linebet wallet balance is separate from Manage Bet Codes API credits. The API provider charges credits for searches and code creation according to its current plan.
