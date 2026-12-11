CREATE TABLE IF NOT EXISTS spider_logs (event_id TEXT PRIMARY KEY, spider_id TEXT NOT NULL, occurred_at TEXT NOT NULL, received_at INTEGER NOT NULL, message TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS spider_logs_by_spider ON spider_logs(spider_id,received_at DESC,event_id DESC);
CREATE INDEX IF NOT EXISTS spider_logs_by_age ON spider_logs(received_at);
