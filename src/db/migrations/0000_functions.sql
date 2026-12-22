CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS unaccent;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE FUNCTION dt_unaccent(value text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, value) $$;
--> statement-breakpoint
-- Without accents the stemmer misses comissao/comissoes, so those plurals are folded by hand.
CREATE FUNCTION dt_fold(value text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
AS $$ SELECT regexp_replace(public.dt_unaccent(value), '(oes|aes|aos)\M', 'ao', 'gi') $$;
--> statement-breakpoint
-- Both forms are indexed: the stemmer needs accents, people often skip them.
-- Angle brackets go away first, or the parser drops what looks like markup.
CREATE FUNCTION dt_vector(value text) RETURNS tsvector
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
  SELECT to_tsvector('pg_catalog.portuguese', plain)
      || to_tsvector('pg_catalog.portuguese', public.dt_fold(plain))
  FROM (SELECT translate(coalesce(value, ''), '<>', '  ')) AS v(plain)
$$;
--> statement-breakpoint
CREATE FUNCTION dt_query(value text) RETURNS tsquery
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
  SELECT websearch_to_tsquery('pg_catalog.portuguese', value)
      || websearch_to_tsquery('pg_catalog.portuguese', public.dt_fold(value))
$$;
--> statement-breakpoint
CREATE FUNCTION dt_json_text(value jsonb) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
  SELECT string_agg(v #>> '{}', ' ')
  FROM jsonb_path_query(value, 'strict $.** ? (@.type() == "string")') AS v
$$;
--> statement-breakpoint
CREATE FUNCTION dt_search(title text, choice text, rationale text, options jsonb, premises jsonb, sources jsonb)
RETURNS tsvector
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
  SELECT setweight(public.dt_vector(title), 'A')
      || setweight(public.dt_vector(choice), 'B')
      || setweight(public.dt_vector(coalesce(rationale, '') || ' ' || coalesce(public.dt_json_text(premises), '')), 'C')
      || setweight(public.dt_vector(coalesce(public.dt_json_text(options), '') || ' ' || coalesce(
           (SELECT string_agg(s ->> 'excerpt', ' ') FROM jsonb_array_elements(sources) AS s), '')), 'D')
$$;
--> statement-breakpoint
-- Matches any of the words. Built from lexemes, so no input can break the syntax.
CREATE FUNCTION dt_query_any(value text) RETURNS tsquery
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
  SELECT coalesce(string_agg(quote_literal(lexeme), ' | '), '')::tsquery
  FROM unnest(public.dt_vector(value))
$$;
