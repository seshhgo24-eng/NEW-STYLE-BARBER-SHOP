create extension if not exists pgcrypto;

alter table public.booking_appointments
  add column if not exists price_usd numeric(10,2);

alter table public.booking_appointments
  drop constraint if exists booking_appointments_service_check;

create table if not exists public.booking_services (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  price_usd numeric(10,2) not null check (price_usd >= 0),
  duration_minutes integer not null check (duration_minutes > 0 and duration_minutes <= 240),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.booking_services (name, price_usd, duration_minutes)
values ('Cejas', 0.50, 60), ('Pelo', 5.00, 60), ('Barba', 1.00, 60)
on conflict (name) do update set
  price_usd = excluded.price_usd,
  duration_minutes = excluded.duration_minutes,
  active = true;

create table if not exists public.booking_blocks (
  id uuid primary key default gen_random_uuid(),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  constraint booking_block_positive_duration check (ends_at > starts_at)
);

create table if not exists public.staff_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  cedula text not null unique check (cedula ~ '^[0-9]{5,12}$'),
  display_name text not null,
  role text not null check (role in ('admin', 'ender')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now(),
  unique (staff_id, endpoint)
);

alter table public.booking_services enable row level security;
alter table public.booking_blocks enable row level security;
alter table public.staff_profiles enable row level security;
alter table public.push_subscriptions enable row level security;

revoke all on public.booking_services, public.booking_blocks, public.staff_profiles, public.push_subscriptions from anon, authenticated;

create or replace function public.staff_me()
returns jsonb
language sql
security definer
set search_path = pg_catalog, public
as $$
  select jsonb_build_object(
    'id', sp.id,
    'cedula', sp.cedula,
    'display_name', sp.display_name,
    'role', sp.role,
    'active', sp.active
  )
  from public.staff_profiles sp
  where sp.id = auth.uid() and sp.active = true;
$$;

revoke all on function public.staff_me() from public;
grant execute on function public.staff_me() to authenticated;

create or replace function public.booking_public_services()
returns json
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(json_agg(
    json_build_object(
      'name', bs.name,
      'price_usd', bs.price_usd,
      'duration_minutes', bs.duration_minutes
    ) order by bs.created_at
  ), '[]'::json)
  from public.booking_services bs
  where bs.active = true;
$$;

revoke all on function public.booking_public_services() from public;
grant execute on function public.booking_public_services() to anon, authenticated;

create or replace function public.booking_occupied(p_day date)
returns table (starts_at timestamptz, ends_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  today date := (now() at time zone 'America/Caracas')::date;
begin
  if p_day is null or p_day < today or p_day > today + 6 then
    raise exception 'Fecha fuera del periodo de reserva' using errcode = '22023';
  end if;
  update public.booking_appointments
  set status = 'expired'
  where status = 'held' and hold_expires_at <= clock_timestamp();

  return query
    select b.starts_at, b.ends_at
    from public.booking_appointments b
    where b.status in ('held', 'pending', 'confirmed')
      and b.starts_at < ((p_day + 1)::timestamp at time zone 'America/Caracas')
      and b.ends_at > (p_day::timestamp at time zone 'America/Caracas')
    union all
    select bb.starts_at, bb.ends_at
    from public.booking_blocks bb
    where bb.starts_at < ((p_day + 1)::timestamp at time zone 'America/Caracas')
      and bb.ends_at > (p_day::timestamp at time zone 'America/Caracas');
end;
$$;

create or replace function public.booking_create(
  p_token uuid,
  p_service text,
  p_start timestamptz,
  p_name text,
  p_phone text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  local_start timestamp;
  today date := (now() at time zone 'America/Caracas')::date;
  duration_minutes integer;
  service_price numeric(10,2);
  service_names text[];
  matched_services integer;
  appointment public.booking_appointments;
  active_for_phone integer;
begin
  if p_token is null or p_service is null or p_start is null or p_name is null or p_phone is null
      or length(trim(p_name)) not between 2 and 100
      or length(trim(p_phone)) not between 7 and 25
      or trim(p_phone) !~ '^[+0-9 ()-]+$' then
    raise exception 'Datos de reserva inválidos' using errcode = '22023';
  end if;

  service_names := array(select trim(name) from unnest(string_to_array(p_service, ' + ')) name);
  duration_minutes := 60;
  select count(*), coalesce(sum(bs.price_usd), 0)
  into matched_services, service_price
  from public.booking_services bs
  where bs.name = any(service_names) and bs.active = true;
  if matched_services <> cardinality(service_names)
      or cardinality(service_names) <> (
        select count(distinct name)
        from unnest(service_names) as names(name)
      ) then
    raise exception 'Servicio no disponible' using errcode = '22023';
  end if;

  update public.booking_appointments
  set status = 'expired'
  where status = 'held' and hold_expires_at <= clock_timestamp();

  select count(*) into active_for_phone
  from public.booking_appointments b
  where b.customer_phone = trim(p_phone)
    and b.status in ('held', 'pending', 'confirmed')
    and b.starts_at >= now();
  if active_for_phone >= 3 then
    raise exception 'Has alcanzado el limite de citas activas' using errcode = '22023';
  end if;

  select * into appointment from public.booking_appointments where access_token = p_token;
  if found then
    if appointment.service = p_service
        and appointment.starts_at = p_start
        and appointment.customer_name = trim(p_name)
        and appointment.customer_phone = trim(p_phone)
        and appointment.status in ('held', 'pending', 'confirmed')
        and appointment.starts_at > now() then
      return jsonb_build_object('token', appointment.access_token, 'status', appointment.status);
    end if;
    raise exception 'La reserva anterior ya no está disponible' using errcode = '22023';
  end if;

  local_start := p_start at time zone 'America/Caracas';
  if local_start::date < today or local_start::date > today + 6
      or extract(isodow from local_start) = 7
      or local_start::time < time '06:00'
      or local_start + make_interval(mins => duration_minutes) > local_start::date + time '22:00'
      or extract(minute from local_start)::integer <> 0
      or extract(second from local_start) <> 0
      or p_start <= now() then
    raise exception 'Horario fuera de atención' using errcode = '22023';
  end if;

  insert into public.booking_appointments (
    access_token, service, starts_at, ends_at, customer_name, customer_phone,
    hold_expires_at, price_usd
  )
  values (
    p_token, p_service, p_start, p_start + make_interval(mins => duration_minutes),
    trim(p_name), trim(p_phone), clock_timestamp() + interval '30 minutes', service_price
  )
  returning * into appointment;
  return jsonb_build_object('token', appointment.access_token, 'status', appointment.status);
exception
  when exclusion_violation or unique_violation then
    select * into appointment from public.booking_appointments where access_token = p_token;
    if found and appointment.service = p_service
        and appointment.starts_at = p_start
        and appointment.customer_name = trim(p_name)
        and appointment.customer_phone = trim(p_phone)
        and appointment.status in ('held', 'pending', 'confirmed')
        and appointment.starts_at > now()
        and (appointment.status <> 'held' or appointment.hold_expires_at > clock_timestamp()) then
      return jsonb_build_object('token', appointment.access_token, 'status', appointment.status);
    end if;
    raise exception 'El horario ya está ocupado' using errcode = '23P01';
end;
$$;

create or replace function public.booking_admin_list(p_from timestamptz default null, p_to timestamptz default null)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  role_value text;
begin
  select sp.role into role_value
  from public.staff_profiles sp
  where sp.id = auth.uid() and sp.active = true;
  if role_value is null then raise exception 'Acceso denegado' using errcode = '42501'; end if;

  update public.booking_appointments
  set status = 'expired'
  where status = 'held' and hold_expires_at <= clock_timestamp();

  return (
    select coalesce(json_agg(json_build_object(
      'id', b.id,
      'service', b.service,
      'starts_at', b.starts_at,
      'ends_at', b.ends_at,
      'customer_name', b.customer_name,
      'customer_phone', b.customer_phone,
      'status', b.status,
      'payment_method', b.payment_method,
      'payment_reference', b.payment_reference,
      'price_usd', b.price_usd,
      'created_at', b.created_at,
      'hold_expires_at', b.hold_expires_at
    ) order by b.starts_at), '[]'::json)
    from public.booking_appointments b
    where b.status in ('held', 'pending', 'confirmed', 'cancelled', 'expired')
      and (p_from is null or b.starts_at >= p_from)
      and (p_to is null or b.starts_at < p_to)
  );
end;
$$;

create or replace function public.booking_admin_set_status(p_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  role_value text;
begin
  select sp.role into role_value
  from public.staff_profiles sp
  where sp.id = auth.uid() and sp.active = true;
  if role_value is null then raise exception 'Acceso denegado' using errcode = '42501'; end if;
  if p_status not in ('confirmed', 'cancelled') then
    raise exception 'Estado no permitido' using errcode = '22023';
  end if;
  update public.booking_appointments set status = p_status where id = p_id;
  if not found then raise exception 'Cita no encontrada' using errcode = '22023'; end if;
end;
$$;

create or replace function public.booking_admin_block(p_start timestamptz, p_end timestamptz, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  role_value text;
  block_id uuid;
begin
  select sp.role into role_value
  from public.staff_profiles sp
  where sp.id = auth.uid() and sp.active = true;
  if role_value is null then raise exception 'Acceso denegado' using errcode = '42501'; end if;
  if p_start is null or p_end is null or p_end <= p_start or p_start <= clock_timestamp() then
    raise exception 'Bloqueo inválido' using errcode = '22023';
  end if;
  if (p_start at time zone 'America/Caracas')::time < time '06:00'
      or (p_end at time zone 'America/Caracas')::time > time '22:00'
      or extract(minute from (p_start at time zone 'America/Caracas')) <> 0
      or extract(minute from (p_end at time zone 'America/Caracas')) <> 0
      or extract(second from (p_start at time zone 'America/Caracas')) <> 0
      or extract(second from (p_end at time zone 'America/Caracas')) <> 0 then
    raise exception 'Bloqueo fuera del horario de atención' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.booking_appointments b
    where b.status in ('held', 'pending', 'confirmed')
      and b.starts_at < p_end and b.ends_at > p_start
  ) then
    raise exception 'Existe una cita dentro de ese horario' using errcode = '23P01';
  end if;

  insert into public.booking_blocks (starts_at, ends_at, reason, created_by)
  values (p_start, p_end, nullif(trim(coalesce(p_reason,'')), ''), auth.uid())
  returning id into block_id;
  return block_id;
exception
  when exclusion_violation then raise exception 'El bloqueo se solapa con otro bloqueo' using errcode = '23P01';
end;
$$;

create or replace function public.booking_admin_create_manual(
  p_service text,
  p_start timestamptz,
  p_name text,
  p_phone text,
  p_payment_method text,
  p_payment_reference text default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  role_value text;
  duration_minutes integer;
  service_price numeric(10,2);
  local_start timestamp;
  service_names text[];
  matched_services integer;
  appointment_id uuid;
begin
  select sp.role into role_value
  from public.staff_profiles sp
  where sp.id = auth.uid() and sp.active = true;
  if role_value is null then raise exception 'Acceso denegado' using errcode = '42501'; end if;

  service_names := array(select trim(name) from unnest(string_to_array(p_service, ' + ')) name);
  duration_minutes := 60;
  select count(*), coalesce(sum(bs.price_usd), 0)
  into matched_services, service_price
  from public.booking_services bs
  where bs.name = any(service_names) and bs.active = true;
  if matched_services <> cardinality(service_names)
      or cardinality(service_names) <> (
        select count(distinct name)
        from unnest(service_names) as names(name)
      )
      or p_start is null
      or p_name is null or length(trim(p_name)) not between 2 and 100
      or p_phone is null or length(trim(p_phone)) not between 7 and 25
      or trim(p_phone) !~ '^[+0-9 ()-]+$'
      or p_payment_method not in ('Pago móvil', 'Efectivo')
      or (p_payment_method = 'Pago móvil' and (p_payment_reference is null or length(trim(p_payment_reference)) not between 1 and 100)) then
    raise exception 'Datos de cita inválidos' using errcode = '22023';
  end if;

  local_start := p_start at time zone 'America/Caracas';
  if extract(isodow from local_start) = 7
      or local_start::time < time '06:00'
      or local_start + make_interval(mins => duration_minutes) > local_start::date + time '22:00'
      or extract(minute from local_start) <> 0
      or extract(second from local_start) <> 0
      or p_start <= now() then
    raise exception 'Horario fuera de atención' using errcode = '22023';
  end if;

  insert into public.booking_appointments (
    service, starts_at, ends_at, customer_name, customer_phone,
    status, payment_method, payment_reference, price_usd
  )
  values (
    trim(p_service), p_start, p_start + make_interval(mins => duration_minutes),
    trim(p_name), trim(p_phone), 'confirmed', p_payment_method,
    case when p_payment_method = 'Pago móvil' then trim(p_payment_reference) else null end,
    service_price
  )
  returning id into appointment_id;
  return appointment_id;
exception
  when exclusion_violation or unique_violation then
    raise exception 'El horario ya está ocupado' using errcode = '23P01';
end;
$$;

create or replace function public.booking_admin_unblock(p_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare role_value text;
begin
  select sp.role into role_value
  from public.staff_profiles sp
  where sp.id = auth.uid() and sp.active = true;
  if role_value is null then raise exception 'Acceso denegado' using errcode = '42501'; end if;
  delete from public.booking_blocks where id = p_id;
end;
$$;

create or replace function public.booking_admin_save_service(p_id uuid, p_name text, p_price numeric, p_duration integer, p_active boolean)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  role_value text;
  service_id uuid;
begin
  select sp.role into role_value
  from public.staff_profiles sp
  where sp.id = auth.uid() and sp.active = true;
  if role_value <> 'admin' then raise exception 'Acceso denegado' using errcode = '42501'; end if;
  if p_name is null or length(trim(p_name)) not between 2 and 60
      or p_price is null or p_price < 0
      or p_duration is null or p_duration <> 60 then
    raise exception 'Servicio inválido' using errcode = '22023';
  end if;
  if p_id is null then
    insert into public.booking_services (name, price_usd, duration_minutes, active)
    values (trim(p_name), p_price, p_duration, coalesce(p_active,true))
    returning id into service_id;
  else
    update public.booking_services
    set name = trim(p_name),
        price_usd = p_price,
        duration_minutes = p_duration,
        active = coalesce(p_active,true),
        updated_at = now()
    where id = p_id
    returning id into service_id;
  end if;
  if service_id is null then raise exception 'Servicio no encontrado' using errcode = '22023'; end if;
  return service_id;
end;
$$;

create or replace function public.booking_admin_services()
returns json
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare role_value text;
begin
  select sp.role into role_value
  from public.staff_profiles sp
  where sp.id = auth.uid() and sp.active = true;
  if role_value <> 'admin' then raise exception 'Acceso denegado' using errcode = '42501'; end if;
  return (
    select coalesce(json_agg(json_build_object(
      'id', bs.id,
      'name', bs.name,
      'price_usd', bs.price_usd,
      'duration_minutes', bs.duration_minutes,
      'active', bs.active
    ) order by bs.created_at), '[]'::json)
    from public.booking_services bs
  );
end;
$$;

create or replace function public.push_register(p_endpoint text, p_p256dh text, p_auth text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare role_value text;
begin
  select sp.role into role_value
  from public.staff_profiles sp
  where sp.id = auth.uid() and sp.active = true;
  if role_value is null then raise exception 'Acceso denegado' using errcode = '42501'; end if;
  if length(coalesce(p_endpoint,'')) < 10 or length(coalesce(p_p256dh,'')) < 20 or length(coalesce(p_auth,'')) < 10 then
    raise exception 'Suscripción de notificaciones inválida' using errcode = '22023';
  end if;
  insert into public.push_subscriptions (staff_id, endpoint, p256dh, auth)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth)
  on conflict (staff_id, endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth;
end;
$$;

revoke all on function public.booking_admin_list(timestamptz,timestamptz) from public;
revoke all on function public.booking_admin_set_status(uuid,text) from public;
revoke all on function public.booking_admin_block(timestamptz,timestamptz,text) from public;
revoke all on function public.booking_admin_create_manual(text,timestamptz,text,text,text,text) from public;
revoke all on function public.booking_admin_unblock(uuid) from public;
revoke all on function public.booking_admin_save_service(uuid,text,numeric,integer,boolean) from public;
revoke all on function public.booking_admin_services() from public;
revoke all on function public.push_register(text,text,text) from public;

grant execute on function public.booking_admin_list(timestamptz,timestamptz) to authenticated;
grant execute on function public.booking_admin_set_status(uuid,text) to authenticated;
grant execute on function public.booking_admin_block(timestamptz,timestamptz,text) to authenticated;
grant execute on function public.booking_admin_create_manual(text,timestamptz,text,text,text,text) to authenticated;
grant execute on function public.booking_admin_unblock(uuid) to authenticated;
grant execute on function public.booking_admin_save_service(uuid,text,numeric,integer,boolean) to authenticated;
grant execute on function public.booking_admin_services() to authenticated;
grant execute on function public.push_register(text,text,text) to authenticated;
