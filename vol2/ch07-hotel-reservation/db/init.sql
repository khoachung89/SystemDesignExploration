-- Runs once, the first time a shard's data volume is created. The payment
-- service keeps its own database; in this sample it shares shard 0's server.
CREATE DATABASE payments OWNER hotel;
