-- Output Rush (decision D20, approved 2026-12-10): a 1v1 game made for phones.
--
-- Rules:
--   1. Each round shows a short code snippet and 4 answers: what it prints, or
--      "Error". 12 seconds to answer, then a 3-second reveal. Rounds run on a
--      fixed clock from starts_at (10 seconds after the match is made), so no
--      server process has to move the game along.
--   2. A right answer scores 100 + up to 100 for speed (falling linearly over
--      the 12 seconds); a wrong or missing answer scores 0. One answer per
--      round, final. The higher total wins; equal totals are a draw.
--   3. While a round is open a player sees only that the rival has answered,
--      never what or whether it was right. Questions appear when their round
--      opens; the right answer is shown to a player once they have answered,
--      and to both at the reveal.
--   4. Quick matches have 10 rounds and change the Rush rating (its own, from
--      1200, K=32, with its own record). Rooms (a 6-character code, as for
--      custom battles) pick 5, 10 or 15 rounds and a preferred difficulty, and
--      are unrated. Forfeit is a loss. A player can be in one coding battle or
--      one Rush match at a time, never both.
--
-- As everywhere else, clients only read (RLS); every change goes through the
-- Worker and the functions below, which only the service role can call.

-- ---------------------------------------------------------------------------
-- Rush rating and record
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column rush_rating integer not null default 1200,
  add column rush_wins integer not null default 0 check (rush_wins >= 0),
  add column rush_losses integer not null default 0 check (rush_losses >= 0),
  add column rush_draws integer not null default 0 check (rush_draws >= 0);
create index profiles_rush_rating_idx on public.profiles (rush_rating desc);

-- The matchmaking queue gets a third queue.
alter table public.matchmaking_queue drop constraint if exists matchmaking_queue_mode_check;
alter table public.matchmaking_queue
  add constraint matchmaking_queue_mode_check check (mode in ('standard', 'blitz', 'rush'));

-- ---------------------------------------------------------------------------
-- tables
-- ---------------------------------------------------------------------------
-- The answers are here, so clients can never read this table.
create table public.rush_questions (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  language text not null check (language in ('python', 'java', 'cpp', 'javascript')),
  difficulty text not null check (difficulty in ('easy', 'medium', 'hard')),
  code text not null check (length(code) between 1 and 2000),
  options jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) = 4),
  answer smallint not null check (answer between 0 and 3),
  is_active boolean not null default true
);

create table public.rush_matches (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'active' check (status in ('active', 'finished')),
  is_rated boolean not null,
  rounds integer not null check (rounds in (5, 10, 15)),
  round_ms integer not null default 12000 check (round_ms > 0),
  reveal_ms integer not null default 3000 check (reveal_ms >= 0),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  finished_at timestamptz,
  winner_id uuid references public.profiles (id) on delete set null,
  finish_reason text check (finish_reason in ('score', 'draw', 'forfeit')),
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index rush_matches_status_ends_idx on public.rush_matches (status, ends_at);

create table public.rush_match_rounds (
  match_id uuid not null references public.rush_matches (id) on delete cascade,
  round_no integer not null check (round_no between 1 and 15),
  question_id uuid not null references public.rush_questions (id),
  primary key (match_id, round_no)
);
create index rush_match_rounds_question_idx on public.rush_match_rounds (question_id);

create table public.rush_players (
  match_id uuid not null references public.rush_matches (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  is_active boolean not null default true,
  -- The last round this player answered. Lets the rival see "answered" live
  -- without seeing the answer or the points.
  answered_round integer not null default 0,
  -- Written when the match ends; during the match the score is computed from
  -- rush_answers so the rival's points stay hidden until each reveal.
  score integer,
  correct integer,
  rating_before integer not null,
  rating_after integer,
  result text check (result in ('win', 'loss', 'draw')),
  primary key (match_id, user_id)
);
-- One Rush match at a time per player, whatever the application logic does.
create unique index rush_players_one_active_per_user
  on public.rush_players (user_id) where is_active;
create index rush_players_user_idx on public.rush_players (user_id, match_id);

create table public.rush_answers (
  match_id uuid not null references public.rush_matches (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  round_no integer not null,
  choice smallint not null check (choice between 0 and 3),
  is_correct boolean not null,
  points integer not null check (points between 0 and 200),
  answered_at timestamptz not null default now(),
  primary key (match_id, user_id, round_no)
);

-- Rooms can be for a coding battle or for Output Rush.
alter table public.custom_rooms
  add column game text not null default 'code' check (game in ('code', 'rush')),
  add column rounds integer check (rounds in (5, 10, 15)),
  add column rush_match_id uuid references public.rush_matches (id) on delete set null,
  add constraint custom_rooms_rush_rounds check ((game = 'rush') = (rounds is not null));

-- ---------------------------------------------------------------------------
-- security: clients read their own matches and players only
-- ---------------------------------------------------------------------------
alter table public.rush_questions enable row level security;
alter table public.rush_matches enable row level security;
alter table public.rush_match_rounds enable row level security;
alter table public.rush_players enable row level security;
alter table public.rush_answers enable row level security;

revoke all on
  public.rush_questions, public.rush_matches, public.rush_match_rounds,
  public.rush_players, public.rush_answers
from anon, authenticated;
grant select on public.rush_matches, public.rush_players to authenticated;
grant all on
  public.rush_questions, public.rush_matches, public.rush_match_rounds,
  public.rush_players, public.rush_answers
to service_role;

create function public.is_rush_participant(p_match uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.rush_players where match_id = p_match and user_id = auth.uid()
  );
$$;

create policy "players read their rush matches"
  on public.rush_matches for select
  to authenticated
  using (public.is_rush_participant(id));

create policy "players read the players of their rush matches"
  on public.rush_players for select
  to authenticated
  using (public.is_rush_participant(match_id));

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.rush_matches, public.rush_players;
  end if;
end;
$$;

create view public.rush_leaderboard
with (security_invoker = true) as
select
  p.id,
  p.username,
  p.avatar,
  p.rush_rating as rating,
  p.rush_wins as wins,
  p.rush_losses as losses,
  p.rush_draws as draws,
  rank() over (order by p.rush_rating desc) as rank
from public.profiles p;
grant select on public.rush_leaderboard to anon, authenticated;

-- ---------------------------------------------------------------------------
-- timing helpers (internal)
-- ---------------------------------------------------------------------------
create function public.rush_round_start(p_match public.rush_matches, p_round integer)
returns timestamptz
language sql
immutable
set search_path = public, pg_temp
as $$
  select p_match.starts_at
    + ((p_round - 1) * (p_match.round_ms + p_match.reveal_ms)) * interval '1 millisecond';
$$;

-- ---------------------------------------------------------------------------
-- finishing a match (internal)
-- ---------------------------------------------------------------------------
-- The only path that ends a Rush match. Idempotent: does nothing unless the
-- match is active. p_winner null is a draw.
create function public.finish_rush(p_match uuid, p_winner uuid, p_reason text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_match public.rush_matches;
  v_a uuid;
  v_b uuid;
  v_ra integer;
  v_rb integer;
  v_score_a numeric;
  v_expected_a numeric;
  v_new_a integer;
  v_new_b integer;
  k constant integer := 32;
begin
  select * into v_match from public.rush_matches where id = p_match for update;
  if not found or v_match.status <> 'active' then
    return false;
  end if;

  select min(user_id::text)::uuid, max(user_id::text)::uuid into v_a, v_b
  from public.rush_players where match_id = p_match;
  if v_a is null or v_a = v_b then
    raise exception 'BATTLE_CORRUPT';
  end if;
  if p_winner is not null and p_winner not in (v_a, v_b) then
    raise exception 'WINNER_NOT_PARTICIPANT';
  end if;

  v_score_a := case when p_winner is null then 0.5 when p_winner = v_a then 1 else 0 end;

  if v_match.is_rated then
    perform 1 from public.profiles where id in (v_a, v_b) order by id for update;
    select rush_rating into v_ra from public.profiles where id = v_a;
    select rush_rating into v_rb from public.profiles where id = v_b;
    v_expected_a := 1 / (1 + power(10::numeric, (v_rb - v_ra) / 400.0));
    v_new_a := round(v_ra + k * (v_score_a - v_expected_a));
    v_new_b := round(v_rb + k * ((1 - v_score_a) - (1 - v_expected_a)));

    update public.profiles set
      rush_rating = v_new_a,
      rush_wins = rush_wins + (v_score_a = 1)::int,
      rush_losses = rush_losses + (v_score_a = 0)::int,
      rush_draws = rush_draws + (v_score_a = 0.5)::int
    where id = v_a;
    update public.profiles set
      rush_rating = v_new_b,
      rush_wins = rush_wins + (v_score_a = 0)::int,
      rush_losses = rush_losses + (v_score_a = 1)::int,
      rush_draws = rush_draws + (v_score_a = 0.5)::int
    where id = v_b;
  else
    select rating_before into v_ra from public.rush_players where match_id = p_match and user_id = v_a;
    select rating_before into v_rb from public.rush_players where match_id = p_match and user_id = v_b;
    v_new_a := v_ra;
    v_new_b := v_rb;
  end if;

  update public.rush_players rp set
    is_active = false,
    score = coalesce((
      select sum(a.points) from public.rush_answers a
      where a.match_id = p_match and a.user_id = rp.user_id
    ), 0),
    correct = (
      select count(*) from public.rush_answers a
      where a.match_id = p_match and a.user_id = rp.user_id and a.is_correct
    ),
    rating_before = case when rp.user_id = v_a then v_ra else v_rb end,
    rating_after = case when rp.user_id = v_a then v_new_a else v_new_b end,
    result = case
      when v_score_a = 0.5 then 'draw'
      when (rp.user_id = v_a) = (v_score_a = 1) then 'win'
      else 'loss'
    end
  where rp.match_id = p_match;

  update public.rush_matches set
    status = 'finished',
    finished_at = now(),
    winner_id = p_winner,
    finish_reason = p_reason
  where id = p_match;
  return true;
end;
$$;

-- Ends a match on points: the higher total wins, equal totals draw.
create function public.finish_rush_by_score(p_match uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_top uuid;
  v_top_score integer;
  v_low_score integer;
begin
  select rp.user_id, coalesce(sum(a.points), 0) into v_top, v_top_score
  from public.rush_players rp
  left join public.rush_answers a on a.match_id = rp.match_id and a.user_id = rp.user_id
  where rp.match_id = p_match
  group by rp.user_id
  order by 2 desc, rp.user_id
  limit 1;

  select min(total) into v_low_score
  from (
    select coalesce(sum(a.points), 0) as total
    from public.rush_players rp
    left join public.rush_answers a on a.match_id = rp.match_id and a.user_id = rp.user_id
    where rp.match_id = p_match
    group by rp.user_id
  ) totals;

  if v_top_score = v_low_score then
    return public.finish_rush(p_match, null, 'draw');
  end if;
  return public.finish_rush(p_match, v_top, 'score');
end;
$$;

create function public.finalize_rush_if_expired(p_match uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not exists (
    select 1 from public.rush_matches
    where id = p_match and status = 'active' and ends_at <= now()
  ) then
    return false;
  end if;
  return public.finish_rush_by_score(p_match);
end;
$$;

-- Cron safety net: ends every match whose clock has run out.
create function public.finalize_expired_rush()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_count integer := 0;
begin
  for v_id in
    select id from public.rush_matches where status = 'active' and ends_at <= now() order by ends_at
  loop
    if public.finalize_rush_if_expired(v_id) then
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

-- The player's running Rush match, if any (ending it first if its time is up).
create function public.active_rush_match(p_user uuid)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_match uuid;
begin
  select match_id into v_match from public.rush_players where user_id = p_user and is_active;
  if not found then
    return null;
  end if;
  perform public.finalize_rush_if_expired(v_match);
  select match_id into v_match from public.rush_players where user_id = p_user and is_active;
  return v_match;
end;
$$;

-- "Busy" now covers both games: rooms, challenges and rematches all ask this.
create or replace function public.in_active_battle(p_user uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_battle uuid;
begin
  select battle_id into v_battle from public.battle_players where user_id = p_user and is_active;
  if found then
    perform public.finalize_battle_if_expired(v_battle);
    if exists (select 1 from public.battle_players where user_id = p_user and is_active) then
      return true;
    end if;
  end if;
  return public.active_rush_match(p_user) is not null;
end;
$$;

-- ---------------------------------------------------------------------------
-- one game at a time (last line of defence)
-- ---------------------------------------------------------------------------
create function public.guard_battle_vs_rush()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if public.active_rush_match(new.user_id) is not null then
    raise exception 'ALREADY_IN_BATTLE';
  end if;
  return new;
end;
$$;

create trigger battle_players_not_in_rush
before insert on public.battle_players
for each row execute function public.guard_battle_vs_rush();

-- Joining a coding queue while in a Rush match is refused.
create trigger matchmaking_queue_not_in_rush
before insert or update on public.matchmaking_queue
for each row when (new.mode <> 'rush')
execute function public.guard_battle_vs_rush();

create function public.guard_rush_vs_battle()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from public.battle_players where user_id = new.user_id and is_active) then
    raise exception 'ALREADY_IN_BATTLE';
  end if;
  return new;
end;
$$;

create trigger rush_players_not_in_battle
before insert on public.rush_players
for each row execute function public.guard_rush_vs_battle();

-- ---------------------------------------------------------------------------
-- making a match (internal)
-- ---------------------------------------------------------------------------
-- p_difficulty is preferred, not required: if there are too few questions of
-- it, others fill the rest. Questions neither player has had come first.
create function public.create_rush_match(
  p_a uuid,
  p_b uuid,
  p_rated boolean,
  p_rounds integer,
  p_difficulty text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_match uuid;
  v_starts timestamptz := now() + interval '10 seconds';
  v_count integer;
begin
  if p_rounds not in (5, 10, 15) or p_difficulty not in ('any', 'easy', 'medium', 'hard') then
    raise exception 'INVALID_INPUT';
  end if;

  insert into public.rush_matches (is_rated, rounds, starts_at, ends_at)
  values (
    p_rated, p_rounds, v_starts,
    v_starts + (p_rounds * (12000 + 3000)) * interval '1 millisecond'
  )
  returning id into v_match;

  insert into public.rush_match_rounds (match_id, round_no, question_id)
  select v_match, row_number() over (), picked.id
  from (
    select q.id
    from public.rush_questions q
    where q.is_active
    order by
      (p_difficulty = 'any' or q.difficulty = p_difficulty) desc,
      (
        select count(*) from public.rush_match_rounds r
        join public.rush_players rp on rp.match_id = r.match_id
        where r.question_id = q.id and rp.user_id in (p_a, p_b)
      ),
      random()
    limit p_rounds
  ) picked;

  get diagnostics v_count = row_count;
  if v_count < p_rounds then
    raise exception 'NO_QUESTIONS_AVAILABLE';
  end if;

  delete from public.matchmaking_queue where user_id in (p_a, p_b);

  insert into public.rush_players (match_id, user_id, rating_before)
  select v_match, p.id, p.rush_rating from public.profiles p where p.id in (p_a, p_b);
  return v_match;
end;
$$;

-- ---------------------------------------------------------------------------
-- player actions (called by the Worker with the signed-in user's id)
-- ---------------------------------------------------------------------------
-- Quick match: queue for Output Rush (heartbeat every 5 s), paired by Rush rating.
create function public.find_rush_match(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_active uuid;
  v_rating integer;
  v_joined timestamptz;
  v_heartbeat timestamptz;
  v_opp uuid;
  v_opp_rating integer;
  v_tier text;
  v_match uuid;
begin
  perform pg_advisory_xact_lock(hashtext('code_wars.matchmaking'));

  v_active := public.active_rush_match(p_user);
  if v_active is not null then
    delete from public.matchmaking_queue where user_id = p_user;
    return jsonb_build_object('status', 'matched', 'match_id', v_active);
  end if;
  if public.in_active_battle(p_user) then
    raise exception 'ALREADY_IN_BATTLE';
  end if;

  select rush_rating into v_rating from public.profiles where id = p_user;
  if not found then
    raise exception 'PROFILE_NOT_FOUND';
  end if;

  delete from public.matchmaking_queue
  where user_id <> p_user and heartbeat_at < now() - interval '15 seconds';

  select joined_at, heartbeat_at into v_joined, v_heartbeat
  from public.matchmaking_queue where user_id = p_user and mode = 'rush';
  if not found or v_heartbeat < now() - interval '15 seconds' then
    v_joined := now();
  elsif now() - v_joined > interval '60 seconds' then
    delete from public.matchmaking_queue where user_id = p_user;
    return jsonb_build_object('status', 'timeout');
  end if;

  select q.user_id into v_opp
  from public.matchmaking_queue q
  where q.user_id <> p_user
    and q.mode = 'rush'
    and abs(q.rating - v_rating) <= public.match_window(v_joined)
    and abs(q.rating - v_rating) <= public.match_window(q.joined_at)
    and not exists (
      select 1 from public.battle_players bp where bp.user_id = q.user_id and bp.is_active
    )
  order by abs(q.rating - v_rating), q.joined_at
  limit 1;

  if v_opp is null then
    insert into public.matchmaking_queue (user_id, rating, joined_at, heartbeat_at, mode)
    values (p_user, v_rating, v_joined, now(), 'rush')
    on conflict (user_id) do update
      set rating = excluded.rating, joined_at = excluded.joined_at, heartbeat_at = now(),
        mode = excluded.mode;
    return jsonb_build_object(
      'status', 'queued',
      'waited_ms', floor(extract(epoch from (now() - v_joined)) * 1000)::bigint
    );
  end if;

  select rush_rating into v_opp_rating from public.profiles where id = v_opp;
  v_tier := case
    when (v_rating + v_opp_rating) / 2 < 1300 then 'easy'
    when (v_rating + v_opp_rating) / 2 < 1600 then 'medium'
    else 'hard'
  end;

  v_match := public.create_rush_match(p_user, v_opp, true, 10, v_tier);
  return jsonb_build_object('status', 'matched', 'match_id', v_match);
end;
$$;

-- Records one answer. Only during its round, once, and scored by the server clock.
create function public.answer_rush(p_user uuid, p_match uuid, p_round integer, p_choice integer)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_match public.rush_matches;
  v_start timestamptz;
  v_elapsed_ms numeric;
  v_answer smallint;
  v_correct boolean;
  v_points integer;
begin
  if p_round is null or p_choice is null or p_choice not between 0 and 3 then
    raise exception 'INVALID_INPUT';
  end if;

  -- Serialises the two players' answers, so "both answered the last round"
  -- is seen exactly once.
  select * into v_match from public.rush_matches where id = p_match for update;
  if not found then
    raise exception 'NOT_FOUND';
  end if;
  if not exists (
    select 1 from public.rush_players where match_id = p_match and user_id = p_user
  ) then
    raise exception 'NOT_PARTICIPANT';
  end if;
  if v_match.status <> 'active' then
    raise exception 'BATTLE_NOT_ACTIVE';
  end if;
  if now() < v_match.starts_at then
    raise exception 'BATTLE_NOT_STARTED';
  end if;

  v_start := public.rush_round_start(v_match, p_round);
  if p_round < 1 or p_round > v_match.rounds
    or now() < v_start
    or now() >= v_start + v_match.round_ms * interval '1 millisecond' then
    raise exception 'ROUND_CLOSED';
  end if;

  select q.answer into v_answer
  from public.rush_match_rounds r
  join public.rush_questions q on q.id = r.question_id
  where r.match_id = p_match and r.round_no = p_round;

  v_elapsed_ms := extract(epoch from (now() - v_start)) * 1000;
  v_correct := p_choice = v_answer;
  v_points := case
    when v_correct then
      100 + round(100 * greatest(0, least(1, 1 - v_elapsed_ms / v_match.round_ms)))::int
    else 0
  end;

  insert into public.rush_answers (match_id, user_id, round_no, choice, is_correct, points)
  values (p_match, p_user, p_round, p_choice, v_correct, v_points)
  on conflict do nothing;
  if not found then
    raise exception 'ALREADY_ANSWERED';
  end if;

  update public.rush_players set answered_round = p_round
  where match_id = p_match and user_id = p_user;

  -- Both have answered the last round: no need to wait for the clock.
  if p_round = v_match.rounds and (
    select count(*) from public.rush_answers where match_id = p_match and round_no = p_round
  ) = 2 then
    perform public.finish_rush_by_score(p_match);
  end if;

  return jsonb_build_object(
    'round', p_round,
    'choice', p_choice,
    'correct', v_correct,
    'points', v_points,
    'answer', v_answer
  );
end;
$$;

create function public.forfeit_rush(p_user uuid, p_match uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_other uuid;
begin
  if not exists (select 1 from public.rush_matches where id = p_match) then
    raise exception 'NOT_FOUND';
  end if;
  if not exists (
    select 1 from public.rush_players where match_id = p_match and user_id = p_user
  ) then
    raise exception 'NOT_PARTICIPANT';
  end if;
  select user_id into v_other
  from public.rush_players where match_id = p_match and user_id <> p_user;
  perform public.finish_rush(p_match, v_other, 'forfeit');
end;
$$;

-- Everything a player may see of a match right now. The rival's choices and
-- points only appear once a round is revealed.
create function public.get_rush_state(p_user uuid, p_match uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_match public.rush_matches;
  v_now timestamptz := now();
  v_over boolean;
begin
  if not exists (select 1 from public.rush_matches where id = p_match) then
    raise exception 'NOT_FOUND';
  end if;
  if not exists (
    select 1 from public.rush_players where match_id = p_match and user_id = p_user
  ) then
    raise exception 'NOT_PARTICIPANT';
  end if;

  perform public.finalize_rush_if_expired(p_match);
  select * into v_match from public.rush_matches where id = p_match;
  v_over := v_match.status <> 'active';

  return jsonb_build_object(
    'server_time', v_now,
    'match', jsonb_build_object(
      'id', v_match.id,
      'status', v_match.status,
      'is_rated', v_match.is_rated,
      'rounds', v_match.rounds,
      'round_ms', v_match.round_ms,
      'reveal_ms', v_match.reveal_ms,
      'starts_at', v_match.starts_at,
      'ends_at', v_match.ends_at,
      'finished_at', v_match.finished_at,
      'winner_id', v_match.winner_id,
      'finish_reason', v_match.finish_reason,
      'room_code', (select code from public.custom_rooms where rush_match_id = p_match limit 1)
    ),
    'players', (
      select jsonb_agg(
        jsonb_build_object(
          'user_id', rp.user_id,
          'username', p.username,
          'avatar', p.avatar,
          'is_you', rp.user_id = p_user,
          'rating_before', rp.rating_before,
          'rating_after', rp.rating_after,
          'result', rp.result,
          'correct', case when v_over then rp.correct end,
          'score', case
            when v_over then coalesce(rp.score, 0)
            else coalesce((
              select sum(a.points)
              from public.rush_answers a
              where a.match_id = p_match and a.user_id = rp.user_id
                and (
                  rp.user_id = p_user
                  or v_now >= public.rush_round_start(v_match, a.round_no)
                    + v_match.round_ms * interval '1 millisecond'
                )
            ), 0)
          end
        )
        order by (rp.user_id = p_user) desc
      )
      from public.rush_players rp
      join public.profiles p on p.id = rp.user_id
      where rp.match_id = p_match
    ),
    'rounds', coalesce((
      select jsonb_agg(round_data order by round_no)
      from (
        select
          r.round_no,
          jsonb_build_object(
            'round', r.round_no,
            'opens_at', public.rush_round_start(v_match, r.round_no),
            'closes_at', public.rush_round_start(v_match, r.round_no)
              + v_match.round_ms * interval '1 millisecond',
            'language', q.language,
            'difficulty', q.difficulty,
            'code', q.code,
            'options', q.options,
            'revealed', revealed,
            'answer', case when revealed or mine.choice is not null then q.answer end,
            'your_choice', mine.choice,
            'your_points', mine.points,
            'rival_answered', theirs.choice is not null,
            'rival_choice', case when revealed then theirs.choice end,
            'rival_points', case when revealed then theirs.points end
          ) as round_data
        from public.rush_match_rounds r
        join public.rush_questions q on q.id = r.question_id
        cross join lateral (
          select v_over or v_now >= public.rush_round_start(v_match, r.round_no)
            + v_match.round_ms * interval '1 millisecond' as revealed
        ) rv
        left join public.rush_answers mine
          on mine.match_id = r.match_id and mine.round_no = r.round_no and mine.user_id = p_user
        left join public.rush_answers theirs
          on theirs.match_id = r.match_id and theirs.round_no = r.round_no
          and theirs.user_id <> p_user
        where r.match_id = p_match
          and v_now >= public.rush_round_start(v_match, r.round_no)
          -- A match that ended early (forfeit) shows only the rounds it reached.
          and (not v_over or public.rush_round_start(v_match, r.round_no) <= v_match.finished_at)
      ) shown
    ), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- rooms: an Output Rush room is a custom room with game = 'rush'
-- ---------------------------------------------------------------------------
create or replace function public.room_json(p_room uuid, p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'server_time', now(),
    'id', r.id,
    'code', r.code,
    'status', r.status,
    'game', r.game,
    'difficulty', r.difficulty,
    'duration_minutes', r.duration_minutes,
    'rounds', r.rounds,
    'expires_at', r.expires_at,
    'battle_id', r.battle_id,
    'rush_match_id', r.rush_match_id,
    'is_host', r.host_id = p_user,
    'host', public.room_player(r.host_id),
    'guest', case when r.guest_id is null then null else public.room_player(r.guest_id) end
  )
  from public.custom_rooms r where r.id = p_room;
$$;

create function public.create_rush_room(p_user uuid, p_difficulty text, p_rounds integer)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room jsonb;
begin
  if p_rounds is null or p_rounds not in (5, 10, 15) then
    raise exception 'INVALID_INPUT';
  end if;
  -- Same checks and code as a battle room; then it becomes a Rush room.
  v_room := public.create_room(p_user, p_difficulty, 15);
  update public.custom_rooms set game = 'rush', rounds = p_rounds
  where id = (v_room ->> 'id')::uuid;
  return public.room_json((v_room ->> 'id')::uuid, p_user);
end;
$$;

-- The host starts: a coding battle, or an unrated Rush match.
create or replace function public.start_room(p_user uuid, p_room uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room public.custom_rooms;
  v_problem uuid;
  v_battle uuid;
  v_match uuid;
  v_starts timestamptz;
begin
  perform public.expire_rooms();
  select * into v_room from public.custom_rooms where id = p_room for update;
  if not found then
    raise exception 'ROOM_NOT_FOUND';
  end if;
  if v_room.host_id <> p_user then
    if v_room.guest_id = p_user then
      raise exception 'NOT_HOST';
    end if;
    raise exception 'NOT_PARTICIPANT';
  end if;
  if v_room.status = 'started' then
    return public.room_json(p_room, p_user);
  end if;
  if v_room.status = 'expired' then
    raise exception 'ROOM_EXPIRED';
  end if;
  if v_room.status <> 'open' then
    raise exception 'ROOM_NOT_OPEN';
  end if;
  if v_room.guest_id is null then
    raise exception 'ROOM_NOT_READY';
  end if;
  if public.in_active_battle(v_room.host_id) or public.in_active_battle(v_room.guest_id) then
    raise exception 'ALREADY_IN_BATTLE';
  end if;

  if v_room.game = 'rush' then
    v_match := public.create_rush_match(
      v_room.host_id, v_room.guest_id, false, v_room.rounds, v_room.difficulty
    );
    update public.custom_rooms
    set status = 'started', rush_match_id = v_match, started_at = now()
    where id = p_room;
    return public.room_json(p_room, p_user);
  end if;

  -- The chosen difficulty (any: all), preferring problems neither has had.
  select p.id into v_problem
  from public.problems p
  where p.is_active
    and (v_room.difficulty = 'any' or p.difficulty = v_room.difficulty)
    and exists (select 1 from public.problem_tests t where t.problem_id = p.id)
  order by
    (
      select count(*) from public.battles b
      join public.battle_players bp on bp.battle_id = b.id
      where b.problem_id = p.id and bp.user_id in (v_room.host_id, v_room.guest_id)
    ),
    random()
  limit 1;
  if v_problem is null then
    raise exception 'NO_PROBLEMS_AVAILABLE';
  end if;

  delete from public.matchmaking_queue where user_id in (v_room.host_id, v_room.guest_id);

  v_starts := now() + interval '10 seconds';
  insert into public.battles (problem_id, starts_at, ends_at, is_rated)
  values (v_problem, v_starts, v_starts + make_interval(mins => v_room.duration_minutes), false)
  returning id into v_battle;

  insert into public.battle_players (battle_id, user_id, rating_before)
  select v_battle, p.id, p.rating from public.profiles p
  where p.id in (v_room.host_id, v_room.guest_id);

  update public.custom_rooms
  set status = 'started', battle_id = v_battle, started_at = now()
  where id = p_room;

  return public.room_json(p_room, p_user);
end;
$$;

-- Recent rooms say which game they were.
create or replace function public.get_recent_rooms(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(row_data order by started_at desc), '[]'::jsonb)
  from (
    select
      r.started_at,
      jsonb_build_object(
        'opponent', public.player_json(case when r.host_id = p_user then r.guest_id else r.host_id end),
        'game', r.game,
        'difficulty', r.difficulty,
        'duration_minutes', r.duration_minutes,
        'rounds', r.rounds,
        'played_at', r.started_at
      ) as row_data
    from public.custom_rooms r
    where r.status = 'started'
      and (r.host_id = p_user or r.guest_id = p_user)
      and r.guest_id is not null
    order by r.started_at desc
    limit 3
  ) recent;
$$;

-- ---------------------------------------------------------------------------
-- function privileges
-- ---------------------------------------------------------------------------
revoke execute on function
  public.is_rush_participant(uuid),
  public.rush_round_start(public.rush_matches, integer),
  public.finish_rush(uuid, uuid, text),
  public.finish_rush_by_score(uuid),
  public.finalize_rush_if_expired(uuid),
  public.finalize_expired_rush(),
  public.active_rush_match(uuid),
  public.guard_battle_vs_rush(),
  public.guard_rush_vs_battle(),
  public.create_rush_match(uuid, uuid, boolean, integer, text),
  public.find_rush_match(uuid),
  public.answer_rush(uuid, uuid, integer, integer),
  public.forfeit_rush(uuid, uuid),
  public.get_rush_state(uuid, uuid),
  public.create_rush_room(uuid, text, integer)
from public, anon, authenticated;

grant execute on function
  public.rush_round_start(public.rush_matches, integer),
  public.finish_rush(uuid, uuid, text),
  public.finish_rush_by_score(uuid),
  public.finalize_rush_if_expired(uuid),
  public.finalize_expired_rush(),
  public.active_rush_match(uuid),
  public.create_rush_match(uuid, uuid, boolean, integer, text),
  public.find_rush_match(uuid),
  public.answer_rush(uuid, uuid, integer, integer),
  public.forfeit_rush(uuid, uuid),
  public.get_rush_state(uuid, uuid),
  public.create_rush_room(uuid, text, integer)
to service_role;

-- Needed by the read policies above.
grant execute on function public.is_rush_participant(uuid) to authenticated, service_role;
