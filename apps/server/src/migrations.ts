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
];
