-- Optional: similarity search ("plans like this one") with pgvector. Supabase ships the extension.
-- Structured filters + full-text cover most queries at POC scale; embeddings add "find similar"
-- and help surface duplicate candidates the geometric fingerprint misses.
create extension if not exists vector;

alter table templates add column embedding vector(1024);   -- set to your embedding model's dimension
create index templates_embedding on templates using hnsw (embedding vector_cosine_ops);

-- nearest neighbours of one template, same division excluded (cross-division duplicates)
create or replace function similar_templates(target uuid, k int default 5)
returns table (id uuid, plan_name text, division text, distance float8)
language sql stable as $$
  select t.id, t.plan_name, d.code, t.embedding <=> s.embedding
  from templates s
  join templates t on t.id <> s.id and t.embedding is not null
  join divisions d on d.id = t.division_id
  where s.id = target and s.embedding is not null and t.division_id <> s.division_id
  order by t.embedding <=> s.embedding
  limit k
$$;
