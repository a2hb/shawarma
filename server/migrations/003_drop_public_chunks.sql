-- Strudel's docs, function reference and example songs are no longer indexed here (AGPL / CC BY-NC-SA text
-- lives in the public check service, which serves it at GET /reference). Only users' own chunks remain.
delete from search_chunks where scope = 'public';
