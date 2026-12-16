-- Two undo requests at the same moment can't both be stored.
CREATE UNIQUE INDEX jobs_one_undo ON jobs (undo_of) WHERE undo_of IS NOT NULL AND status != 'expired';
