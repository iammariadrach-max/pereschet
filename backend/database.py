def check_database(connect, database_error) -> bool:
    """Probe the configured PostgreSQL database without exposing connection details."""
    try:
        with connect(connect_timeout=3, options="-c statement_timeout=2000") as db:
            return db.execute("SELECT 1").fetchone() == (1,)
    except database_error:
        return False
