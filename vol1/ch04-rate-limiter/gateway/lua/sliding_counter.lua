-- Sliding window counter: two fixed windows, the previous one weighted by
-- how much of it still overlaps the sliding window. Cheap and close enough.
-- KEYS[1] = base key   ARGV: now_ms, limit, window_ms
local now, limit, window = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3])
local cur_start = now - (now % window)
local elapsed = now - cur_start
local cur_key = KEYS[1] .. ':' .. cur_start
local prev_key = KEYS[1] .. ':' .. (cur_start - window)

local cur = tonumber(redis.call('GET', cur_key) or '0')
local prev = tonumber(redis.call('GET', prev_key) or '0')
local weight = (window - elapsed) / window
local estimated = prev * weight + cur

if estimated + 1 > limit then
  -- When does the weighted previous window shrink enough for one more?
  local wait = window - elapsed
  local room = limit - 1 - cur
  if prev > 0 and room >= 0 then
    -- need prev * (window - elapsed - t) / window <= room
    wait = math.max(1, math.ceil((window - elapsed) - room * window / prev))
  end
  return {0, 0, wait, wait, 0}
end

cur = redis.call('INCR', cur_key)
redis.call('PEXPIRE', cur_key, 2 * window + 1000)
local remaining = math.floor(limit - (prev * weight + cur))
return {1, math.max(0, remaining), window - elapsed, 0, 0}
