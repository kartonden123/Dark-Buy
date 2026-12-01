-- Dark Buy schema (Supabase / Postgres)
create table if not exists db_profiles (
  user_id uuid primary key references auth.users on delete cascade,
  nick text unique not null,
  klass text,
  pin_hash text,
  avatar_s text,
  avatar_c text,
  balance int not null default 0,
  joined timestamptz default now()
);

create table if not exists db_orders (
  id text primary key,
  author text,
  taken_by text,
  title text,
  descr text,
  klass text,
  room text,
  time_mode text,
  lesson int,
  after_lesson int,
  exact_time text,
  price numeric,
  unit text,
  pay text,
  coin text,
  drop_point text,
  drop_when text,
  urgent boolean default false,
  status text default 'pending',
  review_stars int,
  review_text text,
  review_from text,
  review_at timestamptz,
  created_at timestamptz default now()
);

create table if not exists db_msgs (
  id bigint generated always as identity primary key,
  order_id text references db_orders on delete cascade,
  sender text,
  body text,
  created_at timestamptz default now()
);

create table if not exists db_txns (
  id bigint generated always as identity primary key,
  nick text,
  label text,
  val int,
  created_at timestamptz default now()
);

alter table db_profiles enable row level security;
alter table db_orders enable row level security;
alter table db_msgs enable row level security;
alter table db_txns enable row level security;

drop policy if exists p_sel on db_profiles;
create policy p_sel on db_profiles for select to authenticated using (true);
drop policy if exists p_ins on db_profiles;
create policy p_ins on db_profiles for insert to authenticated with check (true);
drop policy if exists p_upd on db_profiles;
create policy p_upd on db_profiles for update to authenticated using (true) with check (true);

drop policy if exists o_sel on db_orders;
create policy o_sel on db_orders for select to authenticated using (true);
drop policy if exists o_ins on db_orders;
create policy o_ins on db_orders for insert to authenticated with check (true);
drop policy if exists o_upd on db_orders;
create policy o_upd on db_orders for update to authenticated using (true) with check (true);

drop policy if exists m_sel on db_msgs;
create policy m_sel on db_msgs for select to authenticated using (true);
drop policy if exists m_ins on db_msgs;
create policy m_ins on db_msgs for insert to authenticated with check (true);
drop policy if exists m_del on db_msgs;
create policy m_del on db_msgs for delete to authenticated using (true);

drop policy if exists t_sel on db_txns;
create policy t_sel on db_txns for select to authenticated using (true);
drop policy if exists t_ins on db_txns;
create policy t_ins on db_txns for insert to authenticated with check (true);

-- Атомная оплата заказа в DarkCoins с комиссией сервиса
-- Исполнитель получает 97%, комиссия уходит на профиль darkbuy (твой аккаунт)
create or replace function db_pay_order(p_order_id text, p_fee_pct numeric default 3)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  o db_orders%rowtype;
  amt int;
  payout int;
  fee int;
  buyer_nick text;
  buyer_bal int;
begin
  if p_fee_pct < 0 or p_fee_pct > 10 then
    raise exception 'некорректная комиссия';
  end if;

  select * into o from db_orders where id = p_order_id for update;
  if not found then raise exception 'заказ не найден'; end if;
  if o.status <> 'delivered' then raise exception 'заказ ещё не доставлен'; end if;
  if o.pay <> 'dc' then raise exception 'оплата не в DarkCoins'; end if;

  select nick, balance into buyer_nick, buyer_bal from db_profiles where user_id = auth.uid();
  if not found then raise exception 'профиль не найден'; end if;
  if o.author <> buyer_nick then raise exception 'платить может только заказчик'; end if;

  amt := case
    when o.unit = 'dc' then round(o.price * case when o.urgent then 1.5 else 1 end)
    else round(o.price / 10) end;
  payout := round(amt * (100 - p_fee_pct) / 100);
  fee := amt - payout;

  if buyer_bal < amt then raise exception 'недостаточно DarkCoins'; end if;

  update db_profiles set balance = balance - amt where user_id = auth.uid();
  insert into db_txns(nick, label, val) values (buyer_nick, 'оплата: ' || o.title, -amt);

  if o.taken_by is not null then
    update db_profiles set balance = balance + payout where nick = o.taken_by;
    insert into db_txns(nick, label, val) values (o.taken_by, 'заработок: ' || o.title, payout);
  end if;

  if fee > 0 then
    insert into db_profiles(user_id, nick, balance)
    values (gen_random_uuid(), 'darkbuy', 0)
    on conflict (nick) do nothing;
    update db_profiles set balance = balance + fee where nick = 'darkbuy';
    insert into db_txns(nick, label, val) values ('darkbuy', 'комиссия: ' || o.title, fee);
  end if;

  update db_orders set status = 'paid' where id = p_order_id;
end;
$$;

grant execute on function db_pay_order(text, numeric) to authenticated;
revoke execute on function db_pay_order(text, numeric) from anon;

-- ===== Beta additions: realtime + indexes =====
do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
end $$;
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and tablename='db_orders') then
    alter publication supabase_realtime add table db_orders;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and tablename='db_msgs') then
    alter publication supabase_realtime add table db_msgs;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and tablename='db_txns') then
    alter publication supabase_realtime add table db_txns;
  end if;
end $$;

create index if not exists idx_orders_status on db_orders(status);
create index if not exists idx_orders_created on db_orders(created_at desc);
create index if not exists idx_msgs_order on db_msgs(order_id);
create index if not exists idx_msgs_created on db_msgs(created_at);
create index if not exists idx_txns_nick on db_txns(nick);

-- ===== Escrow (balance held on platform, released on buyer confirm) =====
-- Buyer pays from balance: money is frozen (status pending -> paid)
create or replace function db_escrow_pay(p_order_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order db_orders;
  v_amt numeric;
begin
  select * into v_order from db_orders where id = p_order_id;
  if not found then
    raise exception 'order not found';
  end if;
  if v_order.status <> 'delivered' then
    raise exception 'order is not awaiting payment';
  end if;
  if v_order.author <> (select nick from db_profiles where user_id = auth.uid()) then
    raise exception 'only the buyer can pay';
  end if;
  v_amt := round(v_order.price * case when v_order.urgent then 1.5 else 1 end);
  if v_order.unit = 'dc' then
    v_amt := round(v_amt / 10);
  end if;

  update db_profiles
    set balance = balance - v_amt
    where user_id = auth.uid() and balance >= v_amt;
  if not found then
    raise exception 'insufficient balance';
  end if;

  insert into db_txns (nick, label, val)
  values ((select nick from db_profiles where user_id = auth.uid()),
          'оплата: ' || left(v_order.title, 32) || ' (заморожено)', -v_amt);

  update db_orders set status = 'paid' where id = p_order_id;
end;
$$;

-- Buyer confirms receipt: executor gets 97%, 3% fee to 'darkbuy'
create or replace function db_escrow_release(p_order_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order db_orders;
  v_amt numeric;
  v_payout numeric;
  v_fee numeric;
  v_buyer text;
begin
  select * into v_order from db_orders where id = p_order_id;
  if not found then
    raise exception 'order not found';
  end if;
  if v_order.status <> 'paid' then
    raise exception 'order is not in escrow';
  end if;
  select nick into v_buyer from db_profiles where user_id = auth.uid();
  if v_order.author <> v_buyer then
    raise exception 'only the buyer can release';
  end if;

  v_amt := round(v_order.price * case when v_order.urgent then 1.5 else 1 end);
  if v_order.unit = 'dc' then
    v_amt := round(v_amt / 10);
  end if;
  v_payout := round(v_amt * 97 / 100);
  v_fee := v_amt - v_payout;

  insert into db_profiles (user_id, nick, klass, pin_hash, balance)
  values (gen_random_uuid(), 'darkbuy', '', 'system', 0)
  on conflict (nick) do nothing;

  if v_order.taken_by is not null then
    update db_profiles set balance = balance + v_payout where nick = v_order.taken_by;
    insert into db_txns (nick, label, val)
    values (v_order.taken_by, 'заработок: ' || left(v_order.title, 32), v_payout);
  end if;

  if v_fee > 0 then
    update db_profiles set balance = balance + v_fee where nick = 'darkbuy';
    insert into db_txns (nick, label, val)
    values ('darkbuy', 'комиссия 3%: ' || left(v_order.title, 32), v_fee);
  end if;

  update db_orders set status = 'confirmed' where id = p_order_id;
end;
$$;

-- ===== Allow users to delete their own profile and transactions (account wipe) =====
drop policy if exists p_del on db_profiles;
create policy p_del on db_profiles for delete to authenticated using (auth.uid() = user_id);

drop policy if exists t_del on db_txns;
create policy t_del on db_txns for delete to authenticated using (true);

-- ===== Lava top-ups ledger (used by edge functions lava-create / lava-webhook) =====
create table if not exists db_topups (
  order_id text primary key,
  nick text not null,
  amount int not null,
  status text default 'pending',
  created_at timestamptz default now()
);
alter table db_topups enable row level security;
drop policy if exists tp_sel on db_topups;
create policy tp_sel on db_topups for select to authenticated using (true);
create index if not exists idx_topups_nick on db_topups(nick);
