-- A page contains sorted, disjoint intervals with fixed-width hexadecimal bounds.
CREATE TABLE IF NOT EXISTS pages (
    family TEXT NOT NULL, slot INTEGER NOT NULL CHECK (slot IN (0,1)),
    start TEXT NOT NULL, digest TEXT NOT NULL, n INTEGER NOT NULL, payload TEXT NOT NULL,
    PRIMARY KEY(family,slot,start)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS datasets (
    family TEXT PRIMARY KEY, slot INTEGER NOT NULL, version TEXT NOT NULL, published TEXT NOT NULL,
    records INTEGER NOT NULL, blocks INTEGER NOT NULL, pending TEXT
) WITHOUT ROWID;
