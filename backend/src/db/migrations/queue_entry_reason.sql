-- Why someone is visiting, used to suggest a priority to admins. '' means not given.
ALTER TABLE queue_entries ADD COLUMN IF NOT EXISTS reason varchar(20) NOT NULL DEFAULT '';
