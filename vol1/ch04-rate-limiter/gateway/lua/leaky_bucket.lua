-- Leaky bucket as a queue: requests leave at a fixed pace, one every
-- `interval_ms`. A request that fits in the queue is accepted with a delay
-- (the gateway holds it, then forwards it); a full queue means 429.
-- KEYS[1] = time at which the queue is next free   ARGV: now_ms, capacity, interval_ms
local now, capacity, interval = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3])
local key = KEYS[1]

local next_free = tonumber(redis.call('GET', key) or now)
local start = math.max(next_free, now)
local delay = start - now

if delay >= capacity * interval then
  local retry = delay - (capacity - 1) * interval
  return {0, 0, delay, retry, 0}
end

redis.call('SET', key, start + interval, 'PX', delay + interval + 1000)
local queued = math.ceil((start + interval - now) / interval)
return {1, capacity - queued, delay + interval, 0, delay}
