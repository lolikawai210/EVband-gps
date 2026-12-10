// Simulated winding pass route (Hai Van Pass area) for testing without riding
const DEMO_WAYPOINTS = [
  [16.1912, 108.1285, 120],
  [16.1924, 108.1301, 145],
  [16.1939, 108.1322, 178],
  [16.1955, 108.1312, 210],
  [16.1972, 108.1334, 245],
  [16.1986, 108.1361, 280],
  [16.2002, 108.1350, 320],
  [16.2021, 108.1375, 365],
  [16.2040, 108.1404, 410],
  [16.2062, 108.1391, 455],
  [16.2085, 108.1418, 490],
  [16.2104, 108.1446, 470]
];

export function createDemoSimulator(onTick) {
  let timer = null;
  let step = 0;

  function start({ resume = false } = {}) {
    stop();
    if (!resume) step = 0;
    timer = setInterval(() => {
      // Ride up the pass and back down again (no teleport at the end of the route)
      const totalSteps = 460;
      const t = step;
      const lap = step % (totalSteps * 2);
      const along = lap < totalSteps ? lap : totalSteps * 2 - lap;
      const segCount = DEMO_WAYPOINTS.length - 1;
      const progress = (along / totalSteps) * segCount;
      const idx = Math.min(segCount - 1, Math.floor(progress));
      const frac = progress - idx;

      const [lat1, lon1, alt1] = DEMO_WAYPOINTS[idx];
      const [lat2, lon2, alt2] = DEMO_WAYPOINTS[idx + 1];

      const lat = lat1 + (lat2 - lat1) * frac;
      const lon = lon1 + (lon2 - lon1) * frac;
      const altitude = alt1 + (alt2 - alt1) * frac;

      // Speed profile: 0 -> 108 km/h sprint at start, then cornering 45-95 km/h
      let speedKmh = 0;
      if (t < 3) {
        speedKmh = 0;
      } else if (t < 24) {
        speedKmh = ((t - 3) / 21) * 108;
      } else {
        speedKmh = 68 + Math.sin(t * 0.28) * 26 + Math.cos(t * 0.13) * 10;
      }

      const leanDeg = t < 4 ? 0 : Math.sin(t * 0.28) * 34;

      onTick({
        coords: {
          latitude: lat,
          longitude: lon,
          altitude,
          speed: speedKmh / 3.6,
          accuracy: 4.5
        },
        timestamp: Date.now(),
        demoLeanDeg: leanDeg
      });

      step += 1;
    }, 350);
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return { start, stop };
}
