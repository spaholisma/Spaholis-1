-- "Local Member" = already has a membership and just comes to class ($0).
-- "Local Membership" stays for the day they pay it. They were one name in
-- Yoga Finance (Local Member was an alias of Local Membership): split them.

update public.yoga_finance_lists
   set calendar_names = 'LOCAL MONTHLY MEMBER'
 where kind = 'client_type' and label = 'Local Membership';

insert into public.yoga_finance_lists (kind, label, sort_order, active)
select 'client_type', 'Local Member', 4, true
 where not exists (select 1 from public.yoga_finance_lists
                    where kind = 'client_type' and public.acc_norm(label) = 'local member');

insert into public.attendee_labels (name, color, sort_order)
select 'Local Member', '#22c55e', 1
 where not exists (select 1 from public.attendee_labels where public.acc_norm(name) = 'local member');

do $$
begin
  if public.yf_list_label('client_type', 'Local Member') is distinct from 'Local Member'
     or public.yf_list_label('client_type', 'Local Membership') is distinct from 'Local Membership'
     or public.yf_list_label('client_type', 'LOCAL MONTHLY MEMBER') is distinct from 'Local Membership' then
    raise exception 'Local Member / Local Membership are still mixed';
  end if;
end $$;
