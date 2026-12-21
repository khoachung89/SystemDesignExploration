-- Sliding window log: keep the timestamp of every accepted request.
-- Exact, but memory grows with the limit (one sorted-set entry per request).
-- KEYS[1] = sorted set   ARGV: now_ms, limit, window_ms
local now, limit, window = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3])
local key = KEYS[1]

redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)

if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local free_at = tonumber(oldest[2]) + window
  local wait = math.max(1, free_at - now)
  return {0, 0, wait, wait, 0}
end

-- Members must be unique even when two requests share a millisecond.
local seq = redis.call('INCR', key .. ':seq')
redis.call('PEXPIRE', key .. ':seq', window + 1000)
redis.call('ZADD', key, now, now .. '-' .. seq)
redis.call('PEXPIRE', key, window + 1000)

local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
local reset = tonumber(oldest[2]) + window - now
return {1, limit - count - 1, reset, 0, 0}
