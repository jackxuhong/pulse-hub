-- A person's name in other languages, e.g. {"en": "Grandma", "zh": "奶奶"}. "name" stays the default.
ALTER TABLE profiles ADD COLUMN names jsonb NOT NULL DEFAULT '{}'::jsonb;
