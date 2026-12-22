/**
 * Database migrations, applied in order and recorded in schema_migrations.
 * Never edit a migration that has shipped: add a new one.
 */
export const MIGRATIONS: { name: string; sql: string }[] = [
  {
    name: '001_accounts_and_games',
    sql: `
      create table users (
        id uuid primary key default gen_random_uuid(),
        email text not null unique,
        display_name text not null,
        preferences jsonb not null default '{}'::jsonb,
        created_at timestamptz not null default now(),
        last_seen_at timestamptz not null default now()
      );

      create table games (
        id uuid primary key default gen_random_uuid(),
        owner_id uuid not null references users(id) on delete cascade,
        pattern_id text not null,
        status text not null default 'in_progress' check (status in ('in_progress', 'complete', 'abandoned')),
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(),
        completed_at timestamptz
      );
      create index games_owner_created on games (owner_id, created_at desc);

      -- One row per bowler in a game. user_id is set for the signed-in owner's
      -- own slot; other pass-and-play bowlers are just names.
      create table game_players (
        game_id uuid not null references games(id) on delete cascade,
        slot smallint not null check (slot between 0 and 7),
        user_id uuid references users(id) on delete set null,
        name text not null,
        style_id text not null,
        hand text not null check (hand in ('right', 'left')),
        ball_id text not null,
        bumpers boolean not null,
        -- Filled in when the game completes.
        score smallint,
        strikes smallint,
        spares smallint,
        opens smallint,
        splits smallint,
        splits_converted smallint,
        gutters smallint,
        first_balls smallint,
        primary key (game_id, slot)
      );
      create index game_players_user on game_players (user_id) where user_id is not null;

      -- Every ball, in order. "record" is what the rules need (pins, pin
      -- positions, ball track); "throw" and "analysis" keep the full delivery
      -- for replays, stats and (later) server-side verification.
      create table rolls (
        game_id uuid not null references games(id) on delete cascade,
        seq integer not null check (seq >= 0),
        slot smallint not null,
        frame smallint not null check (frame between 0 and 9),
        record jsonb not null,
        throw jsonb,
        analysis jsonb,
        created_at timestamptz not null default now(),
        primary key (game_id, seq)
      );
    `,
  },
  {
    name: '002_player_list',
    sql: `
      -- Who may play. Cloudflare Access proves someone owns an email; this
      -- list decides whether that email may play. Admins manage it in-game.
      create table allowed_emails (
        email text primary key check (email = lower(email) and position('@' in email) > 1),
        is_admin boolean not null default false,
        note text,
        added_by uuid references users(id) on delete set null,
        created_at timestamptz not null default now()
      );
    `,
  },
  {
    name: '003_career_and_challenges',
    sql: `
      create table careers (
        user_id uuid primary key references users(id) on delete cascade,
        state jsonb not null,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
      );

      -- Balls a career bowler owns, as drilled and surfaced.
      create table owned_balls (
        id uuid primary key default gen_random_uuid(),
        user_id uuid not null references users(id) on delete cascade,
        ball_id text not null,
        layout jsonb not null,
        grit integer not null check (grit between 100 and 10000),
        created_at timestamptz not null default now()
      );
      create index owned_balls_user on owned_balls (user_id);

      -- One row per event entered. The seed fixes the opponents' scores.
      create table career_entries (
        id uuid primary key default gen_random_uuid(),
        user_id uuid not null references users(id) on delete cascade,
        event_id text not null,
        seed bigint not null,
        status text not null default 'active' check (status in ('active', 'finished', 'withdrawn')),
        place smallint,
        prize integer,
        xp integer,
        created_at timestamptz not null default now(),
        finished_at timestamptz
      );
      create unique index career_entries_one_active on career_entries (user_id) where status = 'active';

      alter table games add column career_entry_id uuid references career_entries(id) on delete set null;
      create index games_career_entry on games (career_entry_id) where career_entry_id is not null;

      create table challenge_attempts (
        id uuid primary key default gen_random_uuid(),
        user_id uuid not null references users(id) on delete cascade,
        challenge_id text not null,
        score smallint not null,
        balls jsonb not null,
        created_at timestamptz not null default now()
      );
      create index challenge_attempts_board on challenge_attempts (challenge_id, score desc, created_at);
    `,
  },
  {
    name: '004_cloudflare_outbox',
    sql: `
      -- Changes waiting to be sent to the Cloudflare Access email list. One row
      -- per email: the latest change wins. Rows are deleted once applied.
      create table cloudflare_outbox (
        email text primary key,
        action text not null check (action in ('add', 'remove')),
        attempts integer not null default 0,
        last_error text,
        updated_at timestamptz not null default now()
      );
    `,
  },
  {
    name: '005_online',
    sql: `
      -- "Bowl now, compare later": two players each bowl a game on the same pattern.
      create table duels (
        id uuid primary key default gen_random_uuid(),
        challenger_id uuid not null references users(id) on delete cascade,
        opponent_id uuid not null references users(id) on delete cascade,
        pattern_id text not null,
        status text not null default 'open' check (status in ('open', 'complete', 'declined')),
        created_at timestamptz not null default now(),
        completed_at timestamptz,
        check (challenger_id <> opponent_id)
      );
      create index duels_challenger on duels (challenger_id, created_at desc);
      create index duels_opponent on duels (opponent_id, created_at desc);
      alter table games add column duel_id uuid references duels(id) on delete set null;
      create unique index games_one_per_duel_player on games (duel_id, owner_id) where duel_id is not null and status <> 'abandoned';
      -- Live games are bowled together; remember which room they came from.
      alter table games add column live_room text;
    `,
  },
  {
    name: '006_leagues_and_tournaments',
    sql: `
      create table leagues (
        id uuid primary key default gen_random_uuid(),
        name text not null,
        created_by uuid not null references users(id) on delete cascade,
        pattern_id text not null,
        games_per_week smallint not null check (games_per_week between 1 and 5),
        weeks smallint not null check (weeks between 1 and 52),
        start_date date not null,
        handicap_base smallint not null default 220,
        handicap_pct smallint not null default 90 check (handicap_pct between 0 and 100),
        created_at timestamptz not null default now()
      );
      create table league_members (
        league_id uuid not null references leagues(id) on delete cascade,
        user_id uuid not null references users(id) on delete cascade,
        joined_at timestamptz not null default now(),
        primary key (league_id, user_id)
      );
      alter table games add column league_id uuid references leagues(id) on delete set null;
      alter table games add column league_week smallint;
      create index games_league on games (league_id, league_week) where league_id is not null;

      create table tournaments (
        id uuid primary key default gen_random_uuid(),
        name text not null,
        created_by uuid not null references users(id) on delete cascade,
        pattern_id text not null,
        handicap boolean not null default false,
        status text not null default 'registration' check (status in ('registration', 'running', 'finished')),
        champion_id uuid references users(id) on delete set null,
        created_at timestamptz not null default now()
      );
      create table tournament_entrants (
        tournament_id uuid not null references tournaments(id) on delete cascade,
        user_id uuid not null references users(id) on delete cascade,
        seed smallint,
        average_at_start smallint,
        joined_at timestamptz not null default now(),
        primary key (tournament_id, user_id)
      );
      create table tournament_matches (
        id uuid primary key default gen_random_uuid(),
        tournament_id uuid not null references tournaments(id) on delete cascade,
        round smallint not null,
        position smallint not null,
        player1 uuid references users(id) on delete set null,
        player2 uuid references users(id) on delete set null,
        winner uuid references users(id) on delete set null,
        unique (tournament_id, round, position)
      );
      alter table games add column tournament_match_id uuid references tournament_matches(id) on delete set null;
    `,
  },
  {
    name: '007_lanes_and_verified_balls',
    sql: `
      -- The lane a game is bowled on (1-24; 0 = a flat practice lane). Its tilt,
      -- crown and surface come from the number, so the server can replay balls.
      alter table games add column lane smallint not null default 0 check (lane between 0 and 24);
      -- Whether the server replayed the ball's physics itself (false: saved by an
      -- older version, which sent only the result).
      alter table rolls add column verified boolean not null default false;
      -- Balls where the bowler's device and the server disagreed (the server's result was kept).
      alter table rolls add column device_record jsonb;
    `,
  },
  {
    name: '008_bowler_release',
    sql: `
      -- A bowler's own measured release (speed, revs, tilt, rotation), if they entered one.
      alter table game_players add column release jsonb;
    `,
  },
  {
    name: '009_ball_wear',
    sql: `
      -- Ball wear: games since the last resurface (the surface smooths) and oil soaked into the cover.
      alter table owned_balls add column games_on_cover integer not null default 0;
      alter table owned_balls add column soak real not null default 0 check (soak between 0 and 1);
    `,
  },
  {
    name: '010_lane_pairs',
    sql: `
      -- Bowled on a pair of lanes (lane and lane + 1), alternating each frame.
      alter table games add column pair boolean not null default false;
      alter table games add constraint games_pair_lane check (not pair or (lane between 1 and 23 and lane % 2 = 1));
    `,
  },
  {
    name: '011_stepladder',
    sql: `
      -- Knockout bracket, or a qualifying game each and a stepladder final for the top five.
      -- Stepladder qualifying games are round 0 (one row per bowler, no opponent).
      alter table tournaments add column format text not null default 'bracket' check (format in ('bracket', 'stepladder'));
    `,
  },
  {
    name: '012_push',
    sql: `
      -- Server keys made on first start (the VAPID key pair for push).
      create table app_keys (name text primary key, value jsonb not null);
      -- Each device that turned notifications on.
      create table push_subscriptions (
        endpoint text primary key,
        user_id uuid not null references users(id) on delete cascade,
        p256dh text not null,
        auth text not null,
        created_at timestamptz not null default now()
      );
      create index push_subscriptions_user on push_subscriptions (user_id);
      -- The outbox: written in the same transaction as what it announces.
      create table notifications (
        id bigserial primary key,
        user_id uuid not null references users(id) on delete cascade,
        title text not null,
        body text not null,
        url text not null default '/',
        tag text,
        created_at timestamptz not null default now()
      );
      -- The last league week its bowlers were told about.
      alter table leagues add column notified_week smallint not null default 0;
    `,
  },
  {
    name: '013_team_leagues',
    sql: `
      -- Team leagues: teams of team_size bowlers (null: an individual league).
      alter table leagues add column team_size smallint check (team_size between 2 and 5);
      create table league_teams (
        id uuid primary key default gen_random_uuid(),
        league_id uuid not null references leagues(id) on delete cascade,
        name text not null,
        created_at timestamptz not null default now()
      );
      create unique index league_teams_name on league_teams (league_id, lower(name));
      alter table league_members add column team_id uuid references league_teams(id) on delete set null;
    `,
  },
  {
    name: '014_lane_prep',
    sql: `
      -- What the lanes had been through before the game, and the other bowlers
      -- sharing the pair (core's LanePrep). Null: fresh oil, nobody else.
      alter table games add column prep jsonb;
    `,
  },
];
