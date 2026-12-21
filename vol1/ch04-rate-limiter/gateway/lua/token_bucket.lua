-- Token bucket: tokens refill at a steady rate up to `capacity`.
-- A full bucket lets a burst of `capacity` requests through at once.
-- KEYS[1] = hash {tokens, ts}   ARGV: now_ms, capacity, refill_per_sec
local now, capacity, rate = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3])
local key = KEYS[1]

local state = redis.call('HMGET', key, 'tokens', 'ts')
local tokens = tonumber(state[1]) or capacity
local ts = tonumber(state[2]) or now
if now > ts then
  tokens = math.min(capacity, tokens + (now - ts) * rate / 1000)
  ts = now
end

local allowed = 0
local retry = 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
else
  retry = math.ceil((1 - tokens) * 1000 / rate)
end

redis.call('HSET', key, 'tokens', tostring(tokens), 'ts', ts)
redis.call('PEXPIRE', key, math.ceil(capacity * 1000 / rate) + 1000)

-- Time until the bucket is full again.
local reset = math.ceil((capacity - tokens) * 1000 / rate)
return {allowed, math.floor(tokens), reset, retry, 0}
