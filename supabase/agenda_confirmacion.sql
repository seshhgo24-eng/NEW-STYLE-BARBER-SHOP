alter table public.booking_appointments
  add column hold_expires_at timestamptz;

alter table public.booking_appointments
  drop constraint booking_appointments_status_check,
  add constraint booking_appointments_status_check
    check (status in ('held', 'pending', 'confirmed', 'cancelled', 'expired')),
  add constraint booking_held_expiry_check
    check (status <> 'held' or hold_expires_at is not null);

alter table public.booking_appointments
  alter column status set default 'held',
  drop constraint booking_no_overlap,
  add constraint booking_no_overlap exclude using gist (
    tstzrange(starts_at, ends_at, '[)') with &&
  ) where (status in ('held', 'pending', 'confirmed'));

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
      and b.ends_at > (p_day::timestamp at time zone 'America/Caracas');
end;
$$;

drop function public.booking_create(text, timestamptz, text, text);

create function public.booking_create(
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
  appointment public.booking_appointments;
begin
  duration_minutes := case p_service
    when 'Pelo' then 40 when 'Cejas' then 15 when 'Barba' then 15 else null end;
  if p_token is null or duration_minutes is null or p_start is null or p_name is null or p_phone is null
      or length(trim(p_name)) not between 2 and 100
      or length(trim(p_phone)) not between 7 and 25
      or trim(p_phone) !~ '^[+0-9 ()-]+$' then
    raise exception 'Datos de reserva inválidos' using errcode = '22023';
  end if;
  update public.booking_appointments
  set status = 'expired'
  where status = 'held' and hold_expires_at <= clock_timestamp();
  select * into appointment from public.booking_appointments where access_token = p_token;
  if found then
    if appointment.service = p_service and appointment.starts_at = p_start
        and appointment.customer_name = trim(p_name) and appointment.customer_phone = trim(p_phone)
        and appointment.status in ('held', 'pending', 'confirmed') and appointment.starts_at > now() then
      return jsonb_build_object('token', appointment.access_token, 'status', appointment.status);
    end if;
    raise exception 'La reserva anterior ya no está disponible' using errcode = '22023';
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
  insert into public.booking_appointments (
    access_token, service, starts_at, ends_at, customer_name, customer_phone, hold_expires_at
  )
  values (
    p_token, p_service, p_start, p_start + make_interval(mins => duration_minutes),
    trim(p_name), trim(p_phone), clock_timestamp() + interval '30 minutes'
  )
  returning * into appointment;
  return jsonb_build_object('token', appointment.access_token, 'status', appointment.status);
exception
  when exclusion_violation or unique_violation then
    select * into appointment from public.booking_appointments where access_token = p_token;
    if found and appointment.service = p_service and appointment.starts_at = p_start
        and appointment.customer_name = trim(p_name) and appointment.customer_phone = trim(p_phone)
        and appointment.status in ('held', 'pending', 'confirmed') and appointment.starts_at > now()
        and (appointment.status <> 'held' or appointment.hold_expires_at > clock_timestamp()) then
      return jsonb_build_object('token', appointment.access_token, 'status', appointment.status);
    end if;
    raise exception 'El horario ya está ocupado' using errcode = '23P01';
end;
$$;

create or replace function public.booking_restore(p_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  result jsonb;
begin
  update public.booking_appointments
  set status = 'expired'
  where access_token = p_token and status = 'held' and hold_expires_at <= clock_timestamp();
  select jsonb_build_object(
    'service', b.service,
    'starts_at', b.starts_at,
    'customer_name', b.customer_name,
    'customer_phone', b.customer_phone,
    'status', b.status,
    'payment_method', b.payment_method,
    'payment_reference', b.payment_reference,
    'hold_expires_at', b.hold_expires_at,
    'server_now', clock_timestamp()
  ) into result
  from public.booking_appointments b
  where b.access_token = p_token and b.starts_at > now();
  return result;
end;
$$;

drop function public.booking_submit_payment(uuid, text, text);

create function public.booking_submit_payment(p_token uuid, p_method text, p_reference text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  appointment public.booking_appointments;
  reference_value text;
begin
  if p_token is null or p_method is null or p_method not in ('Pago móvil', 'Efectivo')
      or (p_method = 'Pago móvil' and (p_reference is null or length(trim(p_reference)) not between 1 and 100)) then
    raise exception 'Datos de pago inválidos' using errcode = '22023';
  end if;
  reference_value := case when p_method = 'Pago móvil' then trim(p_reference) else null end;
  select * into appointment from public.booking_appointments where access_token = p_token for update;
  if not found then
    raise exception 'La reserva no existe' using errcode = '22023';
  end if;
  if appointment.status in ('pending', 'confirmed')
      and appointment.payment_method = p_method
      and appointment.payment_reference is not distinct from reference_value then
    return jsonb_build_object('status', appointment.status);
  end if;
  if appointment.status <> 'held' or appointment.hold_expires_at <= clock_timestamp()
      or appointment.starts_at <= now() then
    raise exception 'El apartado venció o ya no está disponible' using errcode = '22023';
  end if;
  update public.booking_appointments
  set payment_method = p_method,
      payment_reference = reference_value,
      status = case when p_method = 'Pago móvil' then 'pending' else 'confirmed' end
  where id = appointment.id
  returning * into appointment;
  return jsonb_build_object('status', appointment.status);
end;
$$;

revoke all on function public.booking_create(uuid, text, timestamptz, text, text) from public;
revoke all on function public.booking_submit_payment(uuid, text, text) from public;
grant execute on function public.booking_create(uuid, text, timestamptz, text, text) to anon, authenticated;
grant execute on function public.booking_submit_payment(uuid, text, text) to anon, authenticated;
