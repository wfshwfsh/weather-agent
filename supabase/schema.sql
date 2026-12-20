-- Run once in the Supabase SQL Editor. Re-runnable without deleting data.
begin;
create table if not exists public.weather_observations (
    location_id text not null,
    location_name text not null,
    latitude double precision not null check (latitude between -90 and 90),
    longitude double precision not null check (longitude between -180 and 180),
    observed_at timestamptz not null,
    collected_at timestamptz not null default now(),
    temperature_c double precision not null,
    humidity_pct double precision check (humidity_pct between 0 and 100),
    feels_like_c double precision,
    precipitation_mm double precision check (precipitation_mm >= 0),
    wind_kmh double precision check (wind_kmh >= 0),
    weather_code integer,
    source_interval_seconds integer check (source_interval_seconds > 0),
    source text not null default 'open-meteo',
    primary key (location_id, observed_at, source)
);

alter table public.weather_observations enable row level security;
revoke all on table public.weather_observations from public, anon, authenticated;
grant select on table public.weather_observations to anon, authenticated;
grant select, insert on table public.weather_observations to service_role;
drop policy if exists "Public weather read only" on public.weather_observations;
create policy "Public weather read only"
    on public.weather_observations for select to anon, authenticated using (true);
commit;

-- Verify after the first workflow succeeds:
-- select * from public.weather_observations order by observed_at desc limit 10;
