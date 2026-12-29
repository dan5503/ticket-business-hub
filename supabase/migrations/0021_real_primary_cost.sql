-- tm_marks.paid: checkout price per seat you typed in. market_short() also returns TicketMetric's cheapest primary ticket with fees (pmin). Applied 2026-12-29 as real_primary_cost.
alter table public.tm_marks add column paid numeric check (paid > 0 and paid < 100000);
