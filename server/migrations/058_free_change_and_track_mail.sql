-- visitor_songs: one free change to a track made before signing up, with no account (demo/tryRoutes.ts). `code` stays
-- the track as it was first made; `changed_code` is the track after its one change (what plays and what is kept),
-- `change_request` what was asked (the words sent to the model), `change_chip` which one-tap chip asked it (null for
-- typed words), `change_tries` how many times a change was started (a failed one may be tried once more, never more).
--
-- users: the yes-tick "Email me about my track" of the sign-up sheet. False for every account that exists and for
-- everyone who does not tick. `mail_consent_at` is when the present answer was given (yes or no), and
-- `mail_consent_version` the wording the person saw when they said yes (@shawarma/shared MAIL_CONSENT_VERSION).
--
-- Only adds columns, each with a constant default or none: no table rewrite, and the release before this one runs
-- unchanged beside it.
alter table visitor_songs add column if not exists changed_code text;
alter table visitor_songs add column if not exists change_request text;
alter table visitor_songs add column if not exists change_chip text;
alter table visitor_songs add column if not exists changed_at timestamptz;
alter table visitor_songs add column if not exists change_tries integer not null default 0;

alter table users add column if not exists mail_consent boolean not null default false;
alter table users add column if not exists mail_consent_at timestamptz;
alter table users add column if not exists mail_consent_version text;
