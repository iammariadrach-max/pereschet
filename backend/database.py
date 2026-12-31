def check_database(connect, database_error) -> bool:
    """Probe the configured PostgreSQL database without exposing connection details."""
    try:
        with connect(connect_timeout=3, options="-c statement_timeout=2000") as db:
            return db.execute("SELECT 1").fetchone() == (1,)
    except database_error:
        return False


def history(scenario: str, entry: dict | None = None) -> list[dict]:
    import psycopg
    from psycopg.types.json import Jsonb

    with psycopg.connect(connect_timeout=2, options="-c statement_timeout=2000") as db:
        if db.execute("SELECT to_regclass('transfer_checks')").fetchone()[0] is None:
            # Two Figma windows can be the first clients after installation.
            db.execute("SELECT pg_advisory_xact_lock(741901)")
            db.execute("""
                CREATE TABLE IF NOT EXISTS transfer_checks (
                    scenario text NOT NULL,
                    check_id text NOT NULL,
                    checked_at bigint NOT NULL,
                    payload jsonb NOT NULL,
                    PRIMARY KEY (scenario, check_id)
                )
            """)
            db.execute("""CREATE INDEX IF NOT EXISTS recent_checks
                          ON transfer_checks (scenario, checked_at DESC, check_id DESC)""")
        if entry is not None:
            db.execute("""INSERT INTO transfer_checks VALUES (%s, %s, %s, %s)
                          ON CONFLICT (scenario, check_id) DO NOTHING""",
                       (scenario, entry["id"], entry["checkedAt"], Jsonb(entry)))
            saved = db.execute("""SELECT payload FROM transfer_checks
                                  WHERE scenario = %s AND check_id = %s""",
                               (scenario, entry["id"])).fetchone()[0]
            if saved != entry:
                raise ValueError("check_id_conflict")
            return [saved]
        return [row[0] for row in db.execute("""
            SELECT payload FROM transfer_checks WHERE scenario = %s
            ORDER BY checked_at DESC, check_id DESC LIMIT 20
        """, (scenario,))]
