# Running Ligament: what to look at (draft)

Status: draft, 2026-12-23. For the owner. No timer or alarm runs on its own today, so these looks are the alarm.

## Every working day, five minutes

| Look at | Where | What to do |
|---|---|---|
| Agencies waiting for approval | Account menu, "Admin Panel". Waiting agencies are at the top | Check the website, choose the plan, press "Approve". They are told by email, and were promised an answer within one business day. If the page says the email did not go out, write to them yourself |
| Messages | Admin Panel, "Messages" | Compare with your mailbox. A message that is here and not in the mailbox means its email failed. Answer it from here |
| Your mailbox, hello@withligament.com | Your email | Replies to any Ligament email arrive here, including replies meant for the other company. Forward those |

## Every week, thirty minutes

| Look at | Where | What to do |
|---|---|---|
| Errors | Sentry, project "ligament", last 7 days | `subsystem: email` means an email was refused. The code says why. `missing_api_key_env` means **no email is going out at all**: check the key in Vercel the same day. Any other error names the route. Send it to whoever fixes the code |
| Emails that bounced | Resend, Emails, filter "Bounced" and "Complained" | Ligament does not learn about a bounce. Tell the agency the address is wrong. A complaint: do not write to that address again |
| Is the site up | Open www.withligament.com and sign in | If not: Vercel, Deployments. Go back to the last one that worked ("Instant Rollback"). Then status.supabase.com |
| Storage and database size | Supabase, Reports. Vercel, Storage | At 80 percent of the plan, raise the plan |
| Artificial intelligence (AI) cost | Anthropic console, Usage | A sudden rise: find which company in Ligament's usage records |
| Plans | Supabase, Table Editor, `usage_tracking` | **An agency can change its own plan and count from its browser until a migration closes that.** Compare the plan with what you agreed |

## Every month

| Look at | Where | What to do |
|---|---|---|
| Backups | Supabase, Database, Backups | Is there one from today? Files are not in it: neither contracts nor logos |
| Try a restore | Supabase, into a new project | Once every three months. A backup nobody has restored is a hope |
| Invoices to agencies | Your own list | Ligament does not bill anybody. Compare your list with the agencies that have access |
| Who is an administrator | Supabase: `select email from public.profiles where is_admin` | Only people you know |
| Requests to remove data | Your mailbox | `docs/data-removal.md` |

## When something breaks

1. **"I got no email."** Sentry first, then Resend. If Resend shows "Delivered", it is in their spam folder. The
   agency can press "Try again" or "Resend" on the vendor's row.
2. **"I cannot get in."** Admin Panel: is the agency waiting or paused? Is the address marked as not confirmed? Then
   they have not opened the first email. The sign-in page can send it again.
3. **"I lost my phone"** (two-step sign-in). No screen turns this on today, so it should not happen. If it does:
   check it is really them by phone, then Supabase, Authentication, the user, remove the factor.
4. **"I see another company's data."** Stop everything else. Write down the page and the time, pause both companies,
   and get help the same hour. Keep the evidence.
5. **After a new version goes live and something is wrong:** Vercel, "Instant Rollback". A rollback does not undo a
   database migration.

## Before each new version

Run the scenario tool against staging: `docs/scenario-owner-guide.md`. Any FAIL is a reason to wait.
