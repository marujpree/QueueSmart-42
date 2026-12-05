-- Services in the same category can be suggested as alternatives. '' means none.
ALTER TABLE services ADD COLUMN IF NOT EXISTS category varchar(50) NOT NULL DEFAULT '';
