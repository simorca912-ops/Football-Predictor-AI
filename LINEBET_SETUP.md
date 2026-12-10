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

## Safe one-code test gate

The Linebet booking button is disabled by default. To allow one controlled test attempt only after the provider key has been added as a server secret, set the server-only environment variable `LINEBET_BOOKING_TEST_MODE=true`. The browser status endpoint exposes only whether this switch is active; it never returns the API key. The UI locks its test button after the first successful API response. Keep the switch off until a controlled test is planned, and turn it off again immediately after the one-code trial. Do not enable production use until the resulting code has been manually opened in Linebet and its exact matches and markets have been checked.

Required server secrets:
- `MANAGE_BET_CODES_API_KEY`
- `LINEBET_BOOKING_TEST_MODE=false` (default)

No `VITE_` variable is used for either setting.
