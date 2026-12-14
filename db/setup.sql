-- Run once on your Postgres server as a superuser (for example: psql -U postgres -f db/setup.sql).
-- Change the password first. The hub creates its own tables when it starts.
CREATE ROLE pulse LOGIN PASSWORD 'change-me';
CREATE DATABASE pulse OWNER pulse;
REVOKE ALL ON DATABASE pulse FROM PUBLIC;
