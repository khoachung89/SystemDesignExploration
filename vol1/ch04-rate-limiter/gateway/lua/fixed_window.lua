-- Fixed window counter.
-- KEYS[1] = base key   ARGV: now_ms, limit, window_ms
-- Returns {allowed, remaining, reset_ms, retry_after_ms, delay_ms}
local now, limit, window = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3])
local window_start = now - (now % window)
local key = KEYS[1] .. ':' .. window_start
local reset = window_start + window - now

local count = tonumber(redis.call('GET', key) or '0')
if count >= limit then
  return {0, 0, reset, reset, 0}
end
count = redis.call('INCR', key)
if count == 1 then
  redis.call('PEXPIRE', key, window + 1000)
end
return {1, limit - count, reset, 0, 0}
