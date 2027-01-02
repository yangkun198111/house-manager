ALTER TABLE users ADD COLUMN nickname TEXT NOT NULL DEFAULT '' CHECK(length(nickname)<=24);
