# SecureBank Bug Fix Documentation — Anay Pant

## Table of Contents

- [UI Issues](#ui-issues)
  - [UI-101: Dark Mode Text Visibility](#ui-101-dark-mode-text-visibility)
- [Validation Issues](#validation-issues)
  - [VAL-201: Email Validation](#val-201-email-validation)
  - [VAL-202: Date of Birth Validation](#val-202-date-of-birth-validation)
  - [VAL-203: State Code Validation](#val-203-state-code-validation)
  - [VAL-204: Phone Number Format](#val-204-phone-number-format)
  - [VAL-205: Zero Amount Funding](#val-205-zero-amount-funding)
  - [VAL-206 / VAL-210: Card Number Validation](#val-206--val-210-card-number-validation)
  - [VAL-207: Routing Number Required for Bank Transfers](#val-207-routing-number-required-for-bank-transfers)
  - [VAL-208: Weak Password Requirements](#val-208-weak-password-requirements)
  - [VAL-209: Amount Input Leading Zeros](#val-209-amount-input-leading-zeros)
- [Security Issues](#security-issues)
  - [SEC-301: SSN Stored in Plaintext](#sec-301-ssn-stored-in-plaintext)
  - [SEC-302: Insecure Account Number Generation](#sec-302-insecure-account-number-generation)
  - [SEC-303: XSS in Transaction Descriptions](#sec-303-xss-in-transaction-descriptions)
  - [SEC-304: Multiple Active Sessions Per User](#sec-304-multiple-active-sessions-per-user)
  - [SEC-305: Missing Secure Flag on Session Cookie](#sec-305-missing-secure-flag-on-session-cookie)
  - [SEC-306: JWT Returned in Response Body](#sec-306-jwt-returned-in-response-body)
  - [Known Gap: PII in Request Logs](#known-gap-pii-in-request-logs)
  - [Known Gap: Rate Limiting](#known-gap-rate-limiting)
- [Logic and Performance Issues](#logic-and-performance-issues)
  - [PERF-401: Account Creation Returns Phantom Balance](#perf-401-account-creation-returns-phantom-balance)
  - [PERF-402: Logout Always Reports Success](#perf-402-logout-always-reports-success)
  - [PERF-403: Session Expiry Not Buffered](#perf-403-session-expiry-not-buffered)
  - [PERF-404: Transaction List Not Sorted](#perf-404-transaction-list-not-sorted)
  - [PERF-405 / PERF-406: Wrong Transaction Fetched; Balance Loop](#perf-405--perf-406-wrong-transaction-fetched-balance-loop)
  - [PERF-407: N+1 Query in getTransactions](#perf-407-n1-query-in-gettransactions)
  - [PERF-408: Database Connection Not Closed on Exit](#perf-408-database-connection-not-closed-on-exit)
- [Summary Table](#summary-table)

---

## UI Issues

### UI-101: Dark Mode Text Visibility

**Priority**: Medium | **File**: `app/globals.css`, `components/FundingModal.tsx`

#### Root Cause

The dark-mode media query only updated CSS variables (`--background`, `--foreground`). Native `<input>` elements render with their own default background (white) that Tailwind utility classes cannot override in dark mode — resulting in white text typed on a white input background.

#### Fix

Added input/textarea/select overrides in `globals.css`:

```css
@media (prefers-color-scheme: dark) {
  input, textarea, select {
    background-color: #1f2937;
    color: #f9fafb;
    border-color: #374151;
  }
}
```

`FundingModal.tsx` received the complementary Tailwind `dark:` treatment on its container (`dark:bg-gray-800`), title, labels, and radio spans — fixing both the input and the surrounding modal chrome. The signup page relies on the global CSS override (same functional outcome, different approach).

#### Preventive Measures

- Enforce explicit `dark:` variant classes at the component level for all form containers, not just inputs. The global CSS is a safety net; explicit classes are the authoritative contract.
- Add visual regression screenshots in both light and dark mode to CI.

---

## Validation Issues

### VAL-201: Email Validation

**Priority**: High | **Files**: `app/signup/page.tsx`, `server/routers/auth.ts`, `lib/validation.ts`

#### Root Cause

The starter regex `/^\S+@\S+$/i` accepted addresses without a TLD and common typos like `.con` or `.cmo`. The server Zod schema applied `.toLowerCase()` silently without notifying the user.

#### Fix

1. Tightened the client regex to `/^\S+@\S+\.\w{2,}$/i` (requires a TLD of at least 2 chars).
2. Added `isValidEmailTld()` to `lib/validation.ts` — checks against 7 known typo TLDs. Used in both the signup form's `validate` callback and the server Zod schema's `.refine()`.
3. Added a helper note in the UI: *"Email will be stored in lowercase."*

#### Preventive Measures

- Keep validation logic in a single shared module (`lib/validation.ts`) and import it on both client and server — never duplicate the logic.
- For production, use an email deliverability API to catch disposable or non-existent domains.

---

### VAL-202: Date of Birth Validation

**Priority**: Critical | **File**: `app/signup/page.tsx`, `server/routers/auth.ts`

#### Root Cause

No bounds checking on the date field — only `required`. The browser accepted any date the native picker allowed, including future dates and dates implying the user is under 18.

#### Fix

Client-side `validate` callback:
```ts
validate: (value) => {
  const birth = new Date(value);
  const today = new Date();
  if (birth >= today) return "Date must be in the past";
  const age = (today.getTime() - birth.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
  return age >= 18 || "You must be 18 or older";
},
```

Added `max={new Date().toISOString().split("T")[0]}` on the input and an equivalent Zod `.refine()` on the server.

#### Preventive Measures

- Always enforce age/date constraints server-side; client validation can be bypassed.
- Add an automated test that submits a date 17 years, 364 days ago and expects rejection.

---

### VAL-203: State Code Validation

**Priority**: Medium | **Files**: `app/signup/page.tsx`, `lib/validation.ts`, `server/routers/auth.ts`

#### Root Cause

Regex `/^[A-Z]{2}$/` accepted any two uppercase letters, including invalid codes like `XX` or `ZZ`.

#### Fix

Created `VALID_US_STATE_CODES` (50 states + DC + 5 territories) in `lib/validation.ts`. Client pattern updated to `/^[A-Za-z]{2}$/` (case-insensitive) with a `validate` call to `isValidStateCode()`. Server Zod schema uses `.toUpperCase().refine(isValidStateCode, ...)`.

#### Preventive Measures

- Use a `<select>` dropdown for state codes — invalid input becomes structurally impossible.

---

### VAL-204: Phone Number Format

**Priority**: Medium | **File**: `app/signup/page.tsx`

#### Root Cause

Regex `/^\d{10}$/` accepted only 10-digit US numbers, rejecting valid international numbers.

#### Fix

Updated to `/^\+?\d{10,15}$/` — optional `+` prefix, 10–15 digits (E.164 range).

#### Preventive Measures

- Use `libphonenumber-js` for production — it handles region detection and validation properly.

---

### VAL-205: Zero Amount Funding

**Priority**: High | **File**: `components/FundingModal.tsx`

#### Root Cause

`min: { value: 0.0 }` was set on a `type="text"` input. React Hook Form's `min`/`max` constraints only apply to `type="number"` inputs and are silently ignored on text fields — `$0.00` could be submitted.

#### Fix

Replaced with a `validate` function: `(num > 0 && num <= 10000) || "Amount must be between $0.01 and $10,000"`. Combined with the pattern fix in VAL-209.

#### Preventive Measures

- Never use `min`/`max` RHF constraints on `type="text"` inputs — always use `validate` or `pattern`.

---

### VAL-206 / VAL-210: Card Number Validation

**Priority**: Critical | **Files**: `components/FundingModal.tsx`, `lib/validation.ts`, `server/routers/account.ts`

#### Root Cause

Client validation only checked `value.startsWith("4") || value.startsWith("5")`, missing Amex (34/37 prefix, 15 digits), Mastercard 2-series (2221–2720), and Discover (6011, 65). No Luhn check was performed.

#### Fix

Implemented `luhnCheck()` and `isValidCardNumber()` in `lib/validation.ts`. Supports:
- **Visa**: starts with `4`, 16 digits
- **Mastercard**: 51–55 or 2221–2720, 16 digits
- **Amex**: 34 or 37, 15 digits
- **Discover**: 6011 or 65, 16 digits

All paths run the Luhn check. Used in both the FundingModal `validate` callback and a server-side guard in `account.ts`. Card pattern updated to `/^\d{15,16}$/`.

#### Preventive Measures

- Always run a Luhn check on card numbers — it catches most typos at zero cost.
- In production, use a payment processor SDK (Stripe, Braintree) that handles tokenization; raw card numbers should never transit your own servers.

---

### VAL-207: Routing Number Required for Bank Transfers

**Priority**: High | **Files**: `components/FundingModal.tsx`, `server/routers/account.ts`

#### Root Cause

`routingNumber` was `z.string().optional()` in the Zod schema with no cross-field check enforcing its presence for bank transfers.

#### Fix

Server: added `.superRefine()` to require a valid 9-digit routing number when `fundingSource.type === "bank"`. Simplified from the original redundant check:

```ts
// routing.length !== 9 is subsumed by the regex — removed
if (!routing || !/^\d{9}$/.test(routing)) { ... }
```

Client: routing number field is conditionally rendered for bank transfers and marked `required`.

#### Preventive Measures

- Use `superRefine` for cross-field validation wherever one field's requirements depend on another.

---

### VAL-208: Weak Password Requirements

**Priority**: Critical | **File**: `app/signup/page.tsx`, `server/routers/auth.ts`

#### Root Cause

Only minimum length (8) and a digit were checked. No uppercase, lowercase, or special character requirements.

#### Fix

Added three `validate` rules: `hasUpperCase`, `hasLowerCase`, `hasSpecial`. Server Zod schema enforces the same with a single `.refine()`:

```ts
.refine(
  (p) => /[A-Z]/.test(p) && /[a-z]/.test(p) && /\d/.test(p) && /[^A-Za-z0-9]/.test(p),
  "Password must include uppercase, lowercase, number, and special character"
)
```

#### Preventive Measures

- Apply password policy server-side — client validation can always be bypassed.
- Consider `zxcvbn` for entropy-based strength estimation over character-class rules.

---

### VAL-209: Amount Input Leading Zeros

**Priority**: Medium | **File**: `components/FundingModal.tsx`

#### Root Cause

Regex `/^\d+\.?\d{0,2}$/` accepted strings like `007` or `0100`.

#### Fix

Updated to `/^(?!0\d)\d+(\.\d{1,2})?$/` — negative lookahead rejects a leading `0` followed by another digit. `0.50` and `0.01` remain valid.

#### Preventive Measures

- Normalise numeric inputs before storing (`parseFloat("007").toString()` → `"7"`).

---

## Security Issues

### SEC-301: SSN Stored in Plaintext

**Priority**: Critical | **File**: `server/routers/auth.ts`

#### Root Cause

The initial fix used `bcrypt.hash(ssn)`. This is better than plaintext but wrong for this use case: an SSN has exactly 1,000,000,000 possible values (9 digits). An attacker who steals `bank.db` can precompute bcrypt hashes for every possible SSN on commodity hardware in hours, even at cost 10. The keyspace is too small for bcrypt to provide meaningful protection.

#### Fix

Replaced with HMAC-SHA256 using a server-side secret:

```ts
const SSN_HMAC_SECRET = process.env.SSN_HMAC_SECRET || "temporary-ssn-secret-for-interview";

function hashSsn(ssn: string): string {
  return createHmac("sha256", SSN_HMAC_SECRET).update(ssn).digest("hex");
}
```

HMAC is deterministic (enabling future KYC verification) and requires the secret to compute — an attacker who steals the DB but not the key gets nothing useful. SSN is also stripped from all API responses.

#### Preventive Measures

- Never use bcrypt for values with a small, enumerable keyspace (SSNs, PINs, short codes). Use HMAC with a server secret.
- For values that must be decrypted (not just verified), use AES-256-GCM with the key stored in a secrets vault.

---

### SEC-302: Insecure Account Number Generation

**Priority**: High | **File**: `server/routers/account.ts`

#### Root Cause

`Math.floor(Math.random() * 1000000000)` uses a non-cryptographic PRNG. Its output is potentially predictable, and the range `[0, 999_999_999]` means all padded 10-digit account numbers have a leading zero — reducing effective entropy.

#### Fix

Replaced with `crypto.randomInt(0, 10_000_000_000)` — a CSPRNG that covers the full 10-digit range:

```ts
import { randomInt } from "crypto";
function generateAccountNumber(): string {
  return randomInt(0, 10_000_000_000).toString().padStart(10, "0");
}
```

#### Preventive Measures

- Never use `Math.random()` for any security-sensitive identifier. Use `crypto.randomInt` or `crypto.randomBytes`.

---

### SEC-303: XSS in Transaction Descriptions

**Priority**: Critical | **File**: `components/TransactionList.tsx`

#### Root Cause

Transaction descriptions were rendered with `dangerouslySetInnerHTML={{ __html: transaction.description }}`. Any HTML or script in a description string — from a compromised data source or future user-supplied input — would execute in the victim's browser.

#### Fix

Replaced with plain JSX text interpolation: `{transaction.description ?? "-"}`. React automatically escapes string content, making the fix a structural guarantee rather than a runtime check.

#### Preventive Measures

- Treat `dangerouslySetInnerHTML` as a red flag in code review — its name is intentionally alarming.
- Add a Content Security Policy header as defence-in-depth against any XSS that slips through.
- If rich text is genuinely required, sanitise with `DOMPurify` before passing to `dangerouslySetInnerHTML`.

---

### SEC-304: Multiple Active Sessions Per User

**Priority**: High | **File**: `server/routers/auth.ts`

#### Root Cause

Login and signup only inserted a new session row without invalidating existing ones, allowing unlimited concurrent sessions.

#### Fix

Added `await db.delete(sessions).where(eq(sessions.userId, user.id))` before inserting a new session on both login and signup.

**Trade-off**: this implements a single-session-per-user policy. Logging in on a new device silently invalidates all existing sessions with no notification. This is a deliberate, conservative choice for a banking app — an attacker who obtains a session token loses access the next time the legitimate user logs in. The alternative (multi-device session registry with explicit revocation) is more user-friendly but was out of scope.

The client must handle the resulting `UNAUTHORIZED` response gracefully: clear the session cookie and redirect to `/login` with a clear message, rather than showing a generic error.

#### Preventive Measures

- Emit a notification (email/push) when a new session is created so users can detect unexpected logins.
- For multi-device support: maintain a device registry and let users view and revoke individual sessions from a settings page.

---

### SEC-305: Missing `Secure` Flag on Session Cookie

**Priority**: High | **File**: `server/routers/auth.ts`

#### Root Cause

All `Set-Cookie` headers lacked the `Secure` attribute. Without it, the browser transmits the session cookie over plain HTTP. The same code that works safely on `http://localhost` in development would ship unprotected credentials over the wire in production.

#### Fix

Computed a `SECURE_COOKIE_FLAG` constant at module load time, appended to every `Set-Cookie` string:

```ts
const SECURE_COOKIE_FLAG = process.env.NODE_ENV === "production" ? "; Secure" : "";
```

Local dev continues to work on HTTP; production enforces HTTPS-only cookie transmission.

#### Preventive Measures

- Centralise cookie creation in a helper function so attributes like `Secure`, `HttpOnly`, and `SameSite` cannot be omitted by accident.

---

### SEC-306: JWT Returned in Response Body

**Priority**: Medium | **File**: `server/routers/auth.ts`

#### Root Cause

Both signup and login returned `{ user, token }`. The token was already set as an `HttpOnly` cookie on the same response. Returning it in the JSON body makes it JavaScript-accessible, partially defeating the purpose of `HttpOnly`.

#### Fix

Removed `token` from the return value; replaced with `expiresAt` from the session record (the only information clients legitimately need):

```ts
return { user: { ...user, password: undefined, ssn: undefined }, expiresAt: expiresAt.toISOString() };
```

No client code was consuming the returned `token`, so this is a non-breaking change.

#### Preventive Measures

- When setting an `HttpOnly` cookie, never return the same value in the response body.

---

### Known Gap: PII in Request Logs

**Priority**: High | **Area**: Logging infrastructure

The SSN travels in the tRPC JSON request body. Over HTTPS the transmission is safe in transit. However, many logging pipelines capture raw request bodies — APM tools, reverse proxies, cloud platform function logs. If any of these log the full `POST /api/trpc/auth.signup` body, the raw SSN appears in plaintext even though it is HMAC-hashed in the database.

**No code change implemented** — this requires logging infrastructure configuration outside this codebase. In production:

- Configure your logger to redact known PII fields before output (e.g., `pino`'s `redact: ["body.ssn", "body.password"]`).
- Disable full request body logging; log only sanitised summaries.
- Review your hosting platform's default log capture settings.

---

### Known Gap: Rate Limiting

**Priority**: High | **Area**: `server/routers/auth.ts`

The `auth.login` and `auth.signup` procedures are public endpoints with no rate limiting, enabling credential stuffing, brute-force, and signup spam.

**No code change implemented** — rate limiting belongs at the infrastructure layer or in a dedicated middleware. In production:

1. IP-based rate limiting at the reverse proxy or CDN layer (Nginx `limit_req`, Cloudflare rules).
2. Application-level `express-rate-limit` or tRPC middleware with Redis counters.
3. Account lockout after N failed login attempts.
4. CAPTCHA on signup.

---

## Logic and Performance Issues

### PERF-401: Account Creation Returns Phantom Balance

**Priority**: Critical | **File**: `server/routers/account.ts`

#### Root Cause

If the post-insert DB fetch failed, the mutation returned a hardcoded fallback with `balance: 100` and `id: 0`, causing the dashboard to display a phantom $100 balance.

#### Fix

Replaced the fallback with a hard error:
```ts
if (!account) {
  throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Account was created but could not be retrieved." });
}
return account;
```

#### Preventive Measures

- Never fabricate data as a graceful fallback — throw and let the client handle explicitly.
- Wrap insert + select in a transaction so a failed fetch triggers a rollback.

---

### PERF-402: Logout Always Reports Success

**Priority**: Medium | **File**: `server/routers/auth.ts`

#### Root Cause

`return { success: true }` was unconditional, regardless of whether a session existed.

#### Fix

Changed to `success: !!ctx.user` — accurately reflects whether a live session was found and deleted.

#### Preventive Measures

- API responses must faithfully reflect the operation's outcome. `success: true` for a no-op is a lie that clients may act on.

---

### PERF-403: Session Expiry Not Buffered

**Priority**: High | **File**: `server/trpc.ts`

#### Root Cause

`new Date(session.expiresAt) > new Date()` accepted sessions right up to the expiry timestamp. Near-expiry sessions accepted by this check could be rejected moments later by `jwt.verify()` (which operates on the JWT's own `exp` claim), creating a race condition window.

#### Fix

Added a 5-minute early-expiry buffer:

```ts
const expiryBufferMs = 5 * 60 * 1000;
const isValidSession = session && new Date(session.expiresAt).getTime() - expiryBufferMs > Date.now();
```

**Known gap**: a JWT that passes `jwt.verify()` but is rejected by the DB check (because the buffer has fired) will return `UNAUTHORIZED` to a client holding what they believe is a valid token. The client must handle this by clearing the cookie and redirecting to login with a clear message, not showing a generic error.

#### Preventive Measures

- Short-lived access tokens (15 min) + refresh tokens eliminate the need for an expiry buffer entirely.
- Handle `UNAUTHORIZED` uniformly in client error handlers as "session gone → go to login".

---

### PERF-404: Transaction List Not Sorted

**Priority**: Medium | **File**: `server/routers/account.ts`

#### Root Cause

`getTransactions` had no `ORDER BY` clause. SQLite makes no guarantee about row order without it.

#### Fix

Added `.orderBy(desc(transactions.createdAt))` to return the most recent transactions first.

#### Preventive Measures

- Every list query shown in the UI must have an explicit `ORDER BY`. Treat absence as a code review defect.

---

### PERF-405 / PERF-406: Wrong Transaction Fetched; Balance Loop

**Priority**: Critical | **File**: `server/routers/account.ts`

#### Root Cause (PERF-405)

After inserting a deposit, the fetch query lacked a `WHERE accountId` clause and sorted ascending, so it retrieved the oldest transaction across all accounts — not the newly created one.

#### Root Cause (PERF-406)

The return value was computed with a loop: `for (i < 100) finalBalance += amount / 100`, which accumulates IEEE 754 rounding errors. The DB was correctly updated with `account.balance + amount`, but the API response returned the error-affected loop result.

#### Fix

Both issues are resolved together by wrapping insert → fetch → balance update in a single atomic transaction. `better-sqlite3` transactions are synchronous — no `await` is needed or valid:

```ts
// better-sqlite3 transactions are synchronous — no await needed or valid here.
const depositRecord = db.transaction((tx) => {
  tx.insert(transactions).values({
    accountId: input.accountId, type: "deposit", amount,
    description: `Funding from ${input.fundingSource.type}`,
    status: "completed", processedAt: new Date().toISOString(),
  }).run();

  const created = tx.select().from(transactions)
    .where(eq(transactions.accountId, input.accountId))
    .orderBy(desc(transactions.createdAt))
    .limit(1)
    .get();

  tx.update(accounts).set({ balance: newBalance })
    .where(eq(accounts.id, input.accountId)).run();

  return created;
});

return { transaction: depositRecord, newBalance };
```

`newBalance = account.balance + amount` is computed once before the transaction and used for both the DB update and the response — no loop, no drift.

#### Preventive Measures

- After any INSERT, scope the subsequent SELECT to the account being operated on and sort descending so the latest row is first.
- Store financial amounts as integers (cents) to eliminate IEEE 754 errors entirely.
- Wrap related INSERT + UPDATE sequences in a transaction — partial failures must not leave inconsistent state.

---

### PERF-407: N+1 Query in getTransactions

**Priority**: High | **File**: `server/routers/account.ts`

#### Root Cause

`getTransactions` ran a separate `SELECT accounts WHERE id = ?` for each transaction to look up `accountType`, producing N+1 queries for N transactions.

#### Fix

The account record is already fetched at the start of `getTransactions` to verify ownership. Its `accountType` is reused directly:

```ts
return accountTransactions.map((t) => ({ ...t, accountType: account.accountType }));
```

Reduces N+1 queries to a constant 2 regardless of transaction count.

#### Preventive Measures

- A DB query inside a loop is almost always an N+1 bug. Flag it in code review.
- Use Drizzle's relational query API or a JOIN when fetching related data in bulk.

---

### PERF-408: Database Connection Not Closed on Exit

**Priority**: High | **File**: `lib/db/index.ts`

#### Root Cause

The `better-sqlite3` `Database` instance was never closed. On process exit the file descriptor was left open and any pending WAL journal frames may not have been flushed.

Note: SQLite's WAL mode is specifically designed to survive ungraceful shutdowns without data corruption — this is a best-practice fix, not a critical safeguard. The priority is **High**, not Critical.

#### Fix

```ts
process.on("exit", () => sqlite.close());
process.on("SIGINT", () => { sqlite.close(); process.exit(0); });
process.on("SIGTERM", () => { sqlite.close(); process.exit(0); });
```

Uses the `sqlite` variable already in scope — no need to access `db.$client`.

#### Preventive Measures

- Add shutdown handlers at the same time you open any persistent resource.
- In production, use a process manager (PM2, systemd) that sends SIGTERM before SIGKILL, giving handlers time to run.

---

## Summary Table

| Ticket | Priority | Area | Fix |
|---|---|---|---|
| UI-101 | Medium | UI | Dark-mode CSS for inputs; `dark:` variants on FundingModal container and labels |
| VAL-201 | High | Validation | Tightened email regex + shared `isValidEmailTld()` on client and server |
| VAL-202 | Critical | Validation | Age-18 and past-date checks on client and server |
| VAL-203 | Medium | Validation | Allowlist of valid US state codes in `lib/validation.ts` |
| VAL-204 | Medium | Validation | Phone regex updated to E.164 international format |
| VAL-205 | High | Validation | `validate` function replaces useless `min` on text input |
| VAL-206/210 | Critical | Validation | Luhn check + full card-type prefix detection (Visa, MC, Amex, Discover) |
| VAL-207 | High | Validation | `superRefine` requires routing number for bank transfers |
| VAL-208 | Critical | Validation | Added uppercase, lowercase, special character password requirements |
| VAL-209 | Medium | Validation | Negative lookahead regex rejects leading zeros in amounts |
| SEC-301 | Critical | Security | HMAC-SHA256 + server secret for SSN (bcrypt is precomputable at 10⁹ keyspace) |
| SEC-302 | High | Security | `crypto.randomInt` replaces `Math.random` for account number generation |
| SEC-303 | Critical | Security | Removed `dangerouslySetInnerHTML`; plain JSX text rendering |
| SEC-304 | High | Security | Delete existing sessions on login/signup; single-session policy |
| SEC-305 | High | Security | Conditional `; Secure` cookie flag (production only) |
| SEC-306 | Medium | Security | Removed JWT from response body; return only `expiresAt` |
| PII logs | High | Security | Documented gap — requires logging infra config; no code change |
| Rate limiting | High | Security | Documented gap — requires proxy/CDN layer or tRPC middleware |
| PERF-401 | Critical | Logic | Throw on DB failure instead of returning phantom $100 balance |
| PERF-402 | Medium | Logic | `success: !!ctx.user` on logout instead of always `true` |
| PERF-403 | High | Security | 5-minute early-expiry buffer; client must handle resulting 401 gracefully |
| PERF-404 | Medium | Performance | `orderBy(desc(createdAt))` on transaction list |
| PERF-405/406 | Critical | Logic | Atomic `db.transaction()` for insert→fetch→update; single direct balance addition |
| PERF-407 | High | Performance | Eliminated N+1 by reusing already-fetched account's `accountType` |
| PERF-408 | High | Performance | `process.on("exit/SIGINT/SIGTERM")` graceful shutdown handlers |
