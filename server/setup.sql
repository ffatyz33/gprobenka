-- GHOSTWORKS: база для мини-приложения.
-- Запустить один раз в Supabase: SQL Editor → New query → вставить весь файл → Run.
-- Перед запуском замени ВСТАВЬ_ТОКЕН_БОТА в самом низу на токен бота из @BotFather.

create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
revoke all on schema private from public;

-- настройки (токен бота). Доступа снаружи к схеме private нет
create table if not exists private.config (key text primary key, value text not null);

create table if not exists private.admins (tg_id bigint primary key, created_at timestamptz default now());

create table if not exists private.clients (
  tg_id bigint primary key,
  first text, last text, phone text,
  data jsonb not null default '{}',
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists private.cars (
  id text primary key,
  tg_id bigint not null references private.clients(tg_id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz default now()
);

create table if not exists private.orders (
  id bigserial primary key,
  tg_id bigint not null references private.clients(tg_id) on delete cascade,
  car_id text not null,
  service text not null,
  status text not null default 'wait',
  km int,
  done jsonb not null default '[]',
  note text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists private.photos (
  id text primary key,
  tg_id bigint not null references private.clients(tg_id) on delete cascade,
  car_id text,
  order_id bigint references private.orders(id) on delete cascade,
  stage int,
  data text not null,
  created_at timestamptz default now()
);
create index if not exists photos_order on private.photos(order_id);

alter table private.config enable row level security;
alter table private.admins enable row level security;
alter table private.clients enable row level security;
alter table private.cars enable row level security;
alter table private.orders enable row level security;
alter table private.photos enable row level security;

-- раскодировать значение из строки initData
create or replace function private.url_decode(s text) returns text
language plpgsql immutable as $$
declare r bytea := ''::bytea; i int := 1; n int := length(s); c text;
begin
  while i <= n loop
    c := substr(s, i, 1);
    if c = '%' and i + 2 <= n then r := r || decode(substr(s, i + 1, 2), 'hex'); i := i + 3;
    elsif c = '+' then r := r || '\x20'::bytea; i := i + 1;
    else r := r || convert_to(c, 'UTF8'); i := i + 1;
    end if;
  end loop;
  return convert_from(r, 'UTF8');
end $$;

-- проверка подписи Telegram: возвращает пользователя или ошибку
create or replace function private.tg_user(init_data text) returns jsonb
language plpgsql stable security definer set search_path = private, extensions, public as $$
declare
  p text; k text; v text; h text; usr text; adate bigint;
  parts text[] := '{}';
  dcs text; secret bytea; calc text; token text;
begin
  select value into token from private.config where key = 'bot_token';
  if token is null or token like 'ВСТАВЬ%' then raise exception 'no_bot_token'; end if;
  if init_data is null or init_data = '' then raise exception 'no_init_data'; end if;
  foreach p in array string_to_array(init_data, '&') loop
    k := split_part(p, '=', 1);
    v := private.url_decode(substr(p, length(k) + 2));
    if k = 'hash' then h := v;
    else
      parts := parts || (k || '=' || v);
      if k = 'user' then usr := v; end if;
      if k = 'auth_date' then adate := v::bigint; end if;
    end if;
  end loop;
  select string_agg(x, E'\n' order by x collate "C") into dcs from unnest(parts) x;
  secret := hmac(convert_to(token, 'UTF8'), convert_to('WebAppData', 'UTF8'), 'sha256');
  calc := encode(hmac(convert_to(dcs, 'UTF8'), secret, 'sha256'), 'hex');
  if h is null or calc <> h then raise exception 'bad_signature'; end if;
  if adate is null or extract(epoch from now()) - adate > 7 * 86400 then raise exception 'expired'; end if;
  return usr::jsonb;
end $$;

-- заказ в виде для приложения: с id фото по этапам
create or replace function private.order_json(o private.orders) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'id', o.id, 'car', o.car_id, 'service', o.service, 'status', o.status, 'km', o.km, 'done', o.done, 'note', o.note,
    'created', extract(epoch from o.created_at) * 1000,
    'tg_id', o.tg_id,
    'photos', coalesce((select jsonb_object_agg(stage, ids) from (
       select stage, jsonb_agg(id order by created_at) ids from private.photos where order_id = o.id group by stage) s), '{}'::jsonb))
$$;

create or replace function private.client_bundle(uid bigint) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'client', (select jsonb_build_object('tg_id', tg_id, 'first', first, 'last', last, 'phone', phone, 'data', data,
                                         'created', extract(epoch from created_at) * 1000) from private.clients where tg_id = uid),
    'cars', coalesce((select jsonb_agg(data || jsonb_build_object('id', id) order by (data->>'order')::numeric nulls last, updated_at)
                      from private.cars where tg_id = uid), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(private.order_json(o) order by o.created_at desc) from private.orders o where o.tg_id = uid), '[]'::jsonb))
$$;

-- единая точка входа для приложения
create or replace function public.api(init_data text, action text, payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = private, extensions, public as $$
declare
  u jsonb; uid bigint; adm boolean; res jsonb; c jsonb; ids text[]; oid bigint; new_id text; owner bigint;
begin
  u := private.tg_user(init_data);
  uid := (u->>'id')::bigint;
  adm := exists (select 1 from private.admins where tg_id = uid);

  -- ---------- клиент ----------
  if action = 'me' then
    if not exists (select 1 from private.clients where tg_id = uid) then
      return jsonb_build_object('registered', false, 'isAdmin', adm, 'tg', u);
    end if;
    return private.client_bundle(uid) || jsonb_build_object('registered', true, 'isAdmin', adm);

  elsif action = 'register' or action = 'save_all' then
    insert into private.clients (tg_id, first, last, phone, data)
      values (uid, payload->'client'->>'first', payload->'client'->>'last', payload->'client'->>'phone', coalesce(payload->'client'->'data', '{}'))
      on conflict (tg_id) do update set first = excluded.first, last = excluded.last, phone = excluded.phone,
        data = excluded.data, updated_at = now();
    if payload ? 'cars' then
      select array_agg(x->>'id') into ids from jsonb_array_elements(payload->'cars') x;
      -- машины, которых больше нет в списке, удаляем (только свои)
      delete from private.cars where tg_id = uid and (ids is null or id <> all (ids));
      delete from private.photos where tg_id = uid and order_id is null and (ids is null or car_id <> all (ids));
      for c in select * from jsonb_array_elements(payload->'cars') loop
        select tg_id into owner from private.cars where id = c->>'id';
        if owner is not null and owner <> uid then raise exception 'car_taken'; end if;
        insert into private.cars (id, tg_id, data) values (c->>'id', uid, c - 'id' - 'photoData')
          on conflict (id) do update set data = excluded.data, updated_at = now();
      end loop;
    end if;
    -- первый зарегистрированный становится администратором
    if action = 'register' and not exists (select 1 from private.admins) then
      insert into private.admins (tg_id) values (uid); adm := true;
    end if;
    return private.client_bundle(uid) || jsonb_build_object('registered', true, 'isAdmin', adm);

  elsif action = 'car_photo' then
    if not exists (select 1 from private.cars where id = payload->>'car_id' and tg_id = uid) then raise exception 'not_your_car'; end if;
    new_id := 'car_' || (payload->>'car_id') || '_' || substr(md5(random()::text), 1, 8);
    delete from private.photos where car_id = payload->>'car_id' and order_id is null;
    insert into private.photos (id, tg_id, car_id, data) values (new_id, uid, payload->>'car_id', payload->>'data');
    update private.cars set data = data || jsonb_build_object('photoId', new_id), updated_at = now() where id = payload->>'car_id';
    return jsonb_build_object('id', new_id);

  elsif action = 'photos' then
    select coalesce(jsonb_object_agg(id, data), '{}'::jsonb) into res from private.photos
      where id in (select jsonb_array_elements_text(payload->'ids')) and (tg_id = uid or adm);
    return res;

  elsif action = 'delete_me' then
    delete from private.clients where tg_id = uid;
    return jsonb_build_object('ok', true);

  end if;

  -- ---------- админка ----------
  if not adm then raise exception 'not_admin'; end if;

  if action = 'admin_clients' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'tg_id', cl.tg_id, 'first', cl.first, 'last', cl.last, 'phone', cl.phone,
      'created', extract(epoch from cl.created_at) * 1000,
      'cars', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', data->>'name', 'plate', data->>'plate')) from private.cars where tg_id = cl.tg_id), '[]'::jsonb),
      'active', (select count(*) from private.orders where tg_id = cl.tg_id and status in ('wait', 'work')))
      order by cl.created_at desc), '[]'::jsonb) into res from private.clients cl;
    return res;

  elsif action = 'admin_client' then
    return private.client_bundle((payload->>'tg_id')::bigint);

  elsif action = 'admin_order_create' then
    if not exists (select 1 from private.cars where id = payload->>'car_id' and tg_id = (payload->>'tg_id')::bigint) then raise exception 'no_car'; end if;
    insert into private.orders (tg_id, car_id, service, status, km, note)
      values ((payload->>'tg_id')::bigint, payload->>'car_id', payload->>'service', coalesce(payload->>'status', 'wait'),
              nullif(payload->>'km', '')::int, payload->>'note')
      returning id into oid;
    select private.order_json(o) into res from private.orders o where id = oid;
    return res;

  elsif action = 'admin_order_update' then
    update private.orders set
      status = coalesce(payload->>'status', status),
      done = coalesce(payload->'done', done),
      km = coalesce(nullif(payload->>'km', '')::int, km),
      note = coalesce(payload->>'note', note),
      updated_at = now()
      where id = (payload->>'id')::bigint;
    select private.order_json(o) into res from private.orders o where id = (payload->>'id')::bigint;
    return res;

  elsif action = 'admin_order_delete' then
    delete from private.orders where id = (payload->>'id')::bigint;
    return jsonb_build_object('ok', true);

  elsif action = 'admin_photo_add' then
    select tg_id into owner from private.orders where id = (payload->>'order_id')::bigint;
    if owner is null then raise exception 'no_order'; end if;
    new_id := 'o' || (payload->>'order_id') || '_' || substr(md5(random()::text || clock_timestamp()::text), 1, 10);
    insert into private.photos (id, tg_id, order_id, stage, data)
      values (new_id, owner, (payload->>'order_id')::bigint, (payload->>'stage')::int, payload->>'data');
    return jsonb_build_object('id', new_id);

  elsif action = 'admin_photo_delete' then
    delete from private.photos where id = payload->>'id' and order_id is not null;
    return jsonb_build_object('ok', true);
  end if;

  raise exception 'unknown_action';
end $$;

revoke all on function public.api(text, text, jsonb) from public;
grant execute on function public.api(text, text, jsonb) to anon, authenticated;
revoke all on all functions in schema private from public;

-- токен бота: замени текст в кавычках на токен из @BotFather и запусти
insert into private.config (key, value) values ('bot_token', 'ВСТАВЬ_ТОКЕН_БОТА')
  on conflict (key) do update set value = excluded.value;
