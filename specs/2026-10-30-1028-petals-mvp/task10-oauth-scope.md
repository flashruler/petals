# Task 10 · pass 1 of 3 · OAuth startup access

This addendum records the newly requested Task 10 scope without changing the approved MVP plan.

Petals live T3 startup uses dynamic public-client registration and OAuth authorization-code PKCE through a temporary loopback callback. The user explicitly approves **Full access** once per Petals process. The access token remains in memory; there is no refresh token, and restart or expiry requires a new approval. OAuth expiry must require reconnect and must not fall back to CLI token minting.

`PETALS_T3_AUTH=cli` retains the existing approval-required CLI session. Fake mode remains independent of T3 authentication. Full access removes repeated T3 tool and command approvals; the two Petals Spec approval gates remain part of the workflow.

## Pass 2 · OAuth lifecycle remediation

Untrusted or malformed callback requests receive a local 400 and leave the sign-in pending; only a valid callback with matching state and issuer can complete or deny authorization. One deadline spans callback setup, registration, consent, and token exchange, aborts pending HTTP work, and closes the callback listener and its open connections on completion or failure.
