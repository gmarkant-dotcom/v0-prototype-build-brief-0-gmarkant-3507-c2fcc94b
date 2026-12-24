# The emails Supabase sends for us, and the text to paste

Supabase is the service that signs people in. It sends two of our emails itself: "Confirm sign-up" and
"Reset password". Their text lives in the Supabase dashboard, not in this code, so only the owner can change it.

## Why change them

Today's link can only be finished in the browser that asked for it. Somebody who asks on a computer and opens
the email on a phone is told the link did not work. Some mail programs also open every link before the person
does, and today that can use the link up.

The new link works on any device. Opening it uses nothing up: it shows a page with one button, and the button
uses it, once.

**The code accepts both kinds of link.** The code and the templates can change in either order, and a link that
was already sent keeps working. Release the code first all the same: the version before it uses a new-style
link up when it is opened.

## Before you start

1. Supabase dashboard, the production project, **Authentication**, then **URL Configuration**.
   "Site URL" must be exactly `https://www.withligament.com`, with no slash at the end. The links below begin with it.
2. **Authentication**, then **Emails** (called "Email Templates" in some versions), then **Templates**.
3. Copy the present text of each template into a file of your own. That copy is the way back.

## First: "Reset password"

This is the one people meet on a second device. Replace the whole message body with:

```html
<h2>Choose a new password</h2>
<p>Somebody asked for a new password for this address on Ligament. If it was you, use this link. It works once, on any device.</p>
<p><a href="{{ .SiteURL }}/auth/callback?flow=recovery&token_hash={{ .TokenHash }}&type=recovery&to={{ .RedirectTo }}">Choose a new password</a></p>
<p>If it was not you, do nothing. Your password stays as it is.</p>
```

Suggested subject: `Choose a new password for Ligament`

Then try it: ask for a new password for your own account on a computer, open the email on a phone, press the
button, and save a new password.

## Second, once the first works: "Confirm sign-up"

```html
<h2>Confirm your email address</h2>
<p>Welcome to Ligament. Use this link to confirm your address. It works once, on any device.</p>
<p><a href="{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=email&to={{ .RedirectTo }}">Confirm my address</a></p>
<p>If you did not sign up, do nothing.</p>
```

Suggested subject: `Confirm your email address for Ligament`

This one matters less. Today, somebody who confirms on another device only has to sign in afterwards.

## "Change email address": leave it alone

No page of Ligament lets a person change their address, so this email is not sent. The code refuses a link of
that kind.

## The parts in double braces

Keep them exactly as they are, with the dots. `{{ .TokenHash }}` is the proof in the link. `{{ .RedirectTo }}`
is where the person was going, for example an invitation. Only its path is read, so it cannot send anybody to
another site.

## How to go back

Paste your copy of the old text and save. It works at once and nothing else has to change. In Supabase's own
default text the link is `{{ .ConfirmationURL }}`.

## What was tested, and what was not

- `access.new-password` in the scenario tool, on staging with real links: opened several times first, then used
  from another browser, refused the second time, and the new password works while the old one does not.
- Every confirmation in the scenario tool follows the new kind of link.
- `sign-up.spec.ts` plays today's link in a browser, with the sign-in service's answers made up.
- Not tested: the templates as Supabase sends them. No real email was sent. The trial above is that test.
