-- Enable pgvector for semantic chunk retrieval alongside Postgres full-text search.
create extension if not exists vector with schema extensions;

-- Grounded study corpus produced by packages/content-pipeline (lesson transcripts,
-- deck explanations, and attributed cached Bible passages).
create table if not exists public.content_chunks (
  id text primary key,
  chunk_kind text not null check (chunk_kind in ('transcript', 'quiz-question', 'bible-passage')),
  deck_id text not null,
  legacy_deck_id text,
  lesson_id text not null,
  lesson_number integer not null default 0 check (lesson_number >= 0),
  lesson_title text not null,
  source_file text not null,
  timestamp_start integer not null default 0 check (timestamp_start >= 0),
  timestamp_end integer not null default 0 check (timestamp_end >= 0),
  scripture_refs text[] not null default '{}',
  content text not null check (char_length(content) > 0),
  embedding extensions.vector(1536),
  fts tsvector not null default ''::tsvector,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Attributed, cache-eligible Bible passages used to ground verbatim scripture quotes.
-- ESV text is excluded from shared server storage per Crossway license terms.
create table if not exists public.cached_bible_passages (
  reference text primary key,
  translation text not null check (upper(translation) <> 'ESV'),
  passage_text text not null check (char_length(passage_text) > 0),
  copyright text not null default '',
  source_provider text not null default 'api-bible',
  updated_at timestamptz not null default now()
);

create or replace function public.content_chunks_refresh_fts()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.fts :=
    setweight(to_tsvector('english', coalesce(new.lesson_title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(array_to_string(new.scripture_refs, ' '), '')), 'A') ||
    setweight(to_tsvector('english', coalesce(new.content, '')), 'B');
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_content_chunks_refresh_fts on public.content_chunks;
create trigger trg_content_chunks_refresh_fts
  before insert or update on public.content_chunks
  for each row
  execute function public.content_chunks_refresh_fts();

-- Vector (HNSW cosine), full-text (GIN), scripture ref (GIN), and metadata lookup indexes.
create index if not exists content_chunks_embedding_hnsw_idx
  on public.content_chunks
  using hnsw (embedding extensions.vector_cosine_ops)
  with (m = 16, ef_construction = 64);

create index if not exists content_chunks_fts_gin_idx
  on public.content_chunks
  using gin (fts);

create index if not exists content_chunks_scripture_refs_gin_idx
  on public.content_chunks
  using gin (scripture_refs);

create index if not exists content_chunks_deck_id_idx
  on public.content_chunks (deck_id, lesson_number, timestamp_start);

create index if not exists content_chunks_kind_idx
  on public.content_chunks (chunk_kind);

-- Row-level security: read-only for clients; writes restricted to service_role ingestion.
alter table public.content_chunks enable row level security;
alter table public.cached_bible_passages enable row level security;

revoke all on table public.content_chunks from anon, authenticated;
revoke all on table public.cached_bible_passages from anon, authenticated;

grant select on table public.content_chunks to anon, authenticated;
grant select on table public.cached_bible_passages to anon, authenticated;

drop policy if exists "content_chunks_read_all" on public.content_chunks;
create policy "content_chunks_read_all"
  on public.content_chunks
  for select
  to anon, authenticated
  using (true);

drop policy if exists "cached_bible_passages_read_all" on public.cached_bible_passages;
create policy "cached_bible_passages_read_all"
  on public.cached_bible_passages
  for select
  to anon, authenticated
  using (true);

-- Hybrid retrieval combining pgvector cosine similarity and Postgres FTS/BM25-style ranking
-- fused via Reciprocal Rank Fusion (RRF) and weighted normalized scores.
create or replace function public.match_content_chunks(
  query_text text,
  query_embedding extensions.vector(1536) default null,
  match_count integer default 8,
  filter_deck_id text default null,
  vector_weight double precision default 0.6,
  keyword_weight double precision default 0.4,
  rrf_k integer default 60
)
returns table (
  id text,
  chunk_kind text,
  deck_id text,
  legacy_deck_id text,
  lesson_id text,
  lesson_number integer,
  lesson_title text,
  source_file text,
  timestamp_start integer,
  timestamp_end integer,
  scripture_refs text[],
  content text,
  metadata jsonb,
  vector_score double precision,
  keyword_score double precision,
  hybrid_score double precision
)
language sql
stable
security invoker
set search_path = public, extensions, pg_temp
as $$
  with params as (
    select
      greatest(1, least(coalesce(match_count, 8), 32)) as lim,
      greatest(1, coalesce(rrf_k, 60)) as k,
      websearch_to_tsquery('english', coalesce(nullif(trim(query_text), ''), '')) as tsq,
      coalesce(nullif(trim(query_text), ''), '') as raw_q
  ),
  vec_candidates as (
    select
      c.id,
      greatest(0.0, 1.0 - (c.embedding <=> query_embedding))::double precision as v_score,
      row_number() over (order by c.embedding <=> query_embedding asc) as v_rank
    from public.content_chunks c, params p
    where query_embedding is not null
      and c.embedding is not null
      and (filter_deck_id is null or c.deck_id = filter_deck_id)
    order by c.embedding <=> query_embedding asc
    limit (select lim * 4 from params)
  ),
  kw_candidates as (
    select
      c.id,
      (
        ts_rank_cd(c.fts, p.tsq, 32)::double precision +
        case
          when exists (
            select 1
            from unnest(c.scripture_refs) as sr
            where p.raw_q ilike ('%' || sr || '%')
          ) then 0.5
          else 0.0
        end
      ) as k_score,
      row_number() over (
        order by
          (
            ts_rank_cd(c.fts, p.tsq, 32)::double precision +
            case
              when exists (
                select 1
                from unnest(c.scripture_refs) as sr
                where p.raw_q ilike ('%' || sr || '%')
              ) then 0.5
              else 0.0
            end
          ) desc,
          c.id asc
      ) as k_rank
    from public.content_chunks c, params p
    where p.raw_q <> ''
      and (
        c.fts @@ p.tsq
        or exists (
          select 1
          from unnest(c.scripture_refs) as sr
          where p.raw_q ilike ('%' || sr || '%')
        )
      )
      and (filter_deck_id is null or c.deck_id = filter_deck_id)
    limit (select lim * 4 from params)
  ),
  fused as (
    select
      coalesce(v.id, k.id) as id,
      coalesce(v.v_score, 0.0) as vector_score,
      coalesce(k.k_score, 0.0) as keyword_score,
      (
        coalesce(vector_weight / (p.k + v.v_rank), 0.0) +
        coalesce(keyword_weight / (p.k + k.k_rank), 0.0) +
        (coalesce(v.v_score, 0.0) * vector_weight * 0.25) +
        (least(coalesce(k.k_score, 0.0), 1.0) * keyword_weight * 0.25)
      )::double precision as hybrid_score
    from vec_candidates v
    full outer join kw_candidates k on v.id = k.id
    cross join params p
  )
  select
    c.id,
    c.chunk_kind,
    c.deck_id,
    c.legacy_deck_id,
    c.lesson_id,
    c.lesson_number,
    c.lesson_title,
    c.source_file,
    c.timestamp_start,
    c.timestamp_end,
    c.scripture_refs,
    c.content,
    c.metadata,
    f.vector_score,
    f.keyword_score,
    f.hybrid_score
  from fused f
  join public.content_chunks c on c.id = f.id
  order by f.hybrid_score desc, c.lesson_number asc, c.timestamp_start asc
  limit (select lim from params);
$$;

alter function public.match_content_chunks(
  text,
  extensions.vector,
  integer,
  text,
  double precision,
  double precision,
  integer
) set statement_timeout = '8s';

revoke all on function public.match_content_chunks(
  text,
  extensions.vector,
  integer,
  text,
  double precision,
  double precision,
  integer
) from public;

grant execute on function public.match_content_chunks(
  text,
  extensions.vector,
  integer,
  text,
  double precision,
  double precision,
  integer
) to anon, authenticated, service_role;

-- Explicit role grants (required on newer Supabase projects without default public schema grants).
grant select on public.content_chunks to anon, authenticated;
grant select, insert, update, delete on public.content_chunks to service_role;
grant select on public.cached_bible_passages to anon, authenticated;
grant select, insert, update, delete on public.cached_bible_passages to service_role;
grant execute on function public.match_content_chunks(
  text, extensions.vector, integer, text, double precision, double precision, integer
) to anon, authenticated, service_role;
