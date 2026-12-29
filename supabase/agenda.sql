create table public.booking_appointments (
  id uuid primary key default gen_random_uuid(),
  access_token uuid not null unique default gen_random_uuid(),
  service text not null check (service in ('Cejas', 'Pelo', 'Barba')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  customer_name text not null,
  customer_phone text not null,
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'cancelled')),
  payment_method text check (payment_method in ('Pago móvil', 'Efectivo')),
  payment_reference text,
  created_at timestamptz not null default now(),
  constraint booking_positive_duration check (ends_at > starts_at),
  constraint booking_no_overlap exclude using gist (
    tstzrange(starts_at, ends_at, '[)') with &&
  ) where (status in ('pending', 'confirmed'))
);

alter table public.booking_appointments enable row level security;
revoke all on public.booking_appointments from anon, authenticated;

create function public.booking_occupied(p_day date)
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
  return query
    select b.starts_at, b.ends_at
    from public.booking_appointments b
    where b.status in ('pending', 'confirmed')
      and b.starts_at < ((p_day + 1)::timestamp at time zone 'America/Caracas')
      and b.ends_at > (p_day::timestamp at time zone 'America/Caracas');
end;
$$;

create function public.booking_create(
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
  appointment public.booking_appointments;
begin
  duration_minutes := case p_service
    when 'Pelo' then 40 when 'Cejas' then 15 when 'Barba' then 15 else null end;
  if duration_minutes is null or p_start is null or p_name is null or p_phone is null
      or length(trim(p_name)) not between 2 and 100
      or length(trim(p_phone)) not between 7 and 25
      or trim(p_phone) !~ '^[+0-9 ()-]+$' then
    raise exception 'Datos de reserva inválidos' using errcode = '22023';
  end if;
  local_start := p_start at time zone 'America/Caracas';
  if local_start::date < today or local_start::date > today + 6
      or extract(isodow from local_start) = 7
      or local_start::time < time '09:00'
      or local_start + make_interval(mins => duration_minutes) > local_start::date + time '19:00'
      or extract(minute from local_start)::integer % 15 <> 0
      or extract(second from local_start) <> 0
      or p_start <= now() then
    raise exception 'Horario fuera de atención' using errcode = '22023';
  end if;
  insert into public.booking_appointments (service, starts_at, ends_at, customer_name, customer_phone)
  values (p_service, p_start, p_start + make_interval(mins => duration_minutes), trim(p_name), trim(p_phone))
  returning * into appointment;
  return jsonb_build_object('token', appointment.access_token);
exception
  when exclusion_violation then
    raise exception 'El horario ya está ocupado' using errcode = '23P01';
end;
$$;

create function public.booking_restore(p_token uuid)
returns jsonb
language sql
security definer
set search_path = pg_catalog, public
as $$
  select jsonb_build_object(
    'service', b.service,
    'starts_at', b.starts_at,
    'customer_name', b.customer_name,
    'customer_phone', b.customer_phone,
    'status', b.status,
    'payment_method', b.payment_method,
    'payment_reference', b.payment_reference
  )
  from public.booking_appointments b
  where b.access_token = p_token and b.status in ('pending', 'confirmed') and b.starts_at > now();
$$;

create function public.booking_submit_payment(p_token uuid, p_method text, p_reference text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if p_token is null or p_method is null or p_method not in ('Pago móvil', 'Efectivo')
      or (p_method = 'Pago móvil' and (p_reference is null or length(trim(p_reference)) not between 1 and 100)) then
    raise exception 'Datos de pago inválidos' using errcode = '22023';
  end if;
  update public.booking_appointments
  set payment_method = p_method,
      payment_reference = case when p_method = 'Pago móvil' then trim(p_reference) else null end
  where access_token = p_token and status = 'pending';
  if not found then
    raise exception 'La reserva no está pendiente' using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.booking_occupied(date) from public;
revoke all on function public.booking_create(text, timestamptz, text, text) from public;
revoke all on function public.booking_restore(uuid) from public;
revoke all on function public.booking_submit_payment(uuid, text, text) from public;
grant execute on function public.booking_occupied(date) to anon, authenticated;
grant execute on function public.booking_create(text, timestamptz, text, text) to anon, authenticated;
grant execute on function public.booking_restore(uuid) to anon, authenticated;
grant execute on function public.booking_submit_payment(uuid, text, text) to anon, authenticated;
