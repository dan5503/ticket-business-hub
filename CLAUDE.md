# Working on the ticket hub

More than one Claude chat edits this repo, and every push to `site/` publishes the live hub. Follow this order.

1. **Before editing:** `git pull --ff-only origin main`, then `git log -5` to see what other chats just changed. Work from that, never from an older copy.
2. **One push per finished request.** Batch the edits, test, then commit and push to `main` once. No test pushes, and no probe workflows.
3. **If the push is rejected**, another chat pushed first: `git pull --rebase origin main`, retest, push. Never force-push.
4. **Check that it is live before saying so.** `gh run list -w pages.yml -L 3` must show `success` for your commit or a newer one. A newer run contains every earlier change.
5. **If it is `queued` or `pending`, leave it alone.** Never cancel or re-dispatch it: that loses the place in line. Look at githubstatus.com for an Actions problem, tell Daniel plainly that it is done but not live yet, and set one follow-up check with `send_later`.
6. **If it failed**, re-dispatch once: `gh api -X POST repos/dan5503/ticket-business-hub/actions/workflows/pages.yml/dispatches -f ref=main`.

- Do not change `cancel-in-progress: false` in `pages.yml`. When it was `true`, each push cancelled the one in line, and on Dec 30, 2026 nothing published for hours during a GitHub outage.
- Migrations: number them after the highest file in `supabase/migrations` after pulling, and apply them before pushing the page that needs them. The page must still work if it goes live late.
- A new module in `site/assets` needs a `modulepreload` line in `site/app.html`.
- This repo is public: no keys, passwords, sales numbers or meeting notes in it. Private content goes in Supabase.
- Resale prices are always the seller's price, before buyer fees. TicketMetric's StubHub get-in is already before fees; its SeatGeek price is not, so use DataIQ's `sg_get_in` or `private.sg_base()`. Never multiply StubHub by 0.78 again. Costs on Ticketmaster stay with fees, because that is what he pays.
