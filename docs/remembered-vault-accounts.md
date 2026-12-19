# Remembered vault account choice

Guest Console can optionally remember an explicitly approved, single login account for the exact client, profile and requesting HTTPS origin. This only selects a currently enabled, unchanged origin binding when live policy allows sign-in; it does not authorize a new origin, survive binding changes, or suppress Ask. Explicit account selections still take priority. The preference contains only the scoped handle and fingerprint, never a credential.

The daemon saves the choice after a direct same-origin password submit only when the settled page has visible positive evidence of the configured username and a sign-out control. An unmarked landing page, redirect-only flow, OTP continuation, agent request, hosted Portal response, or multi-account approval does not learn. Operators can continue choosing an account each time using Ask. Removing the origin binding, restricting policy, or revoking the client makes the remembered preference unusable.
