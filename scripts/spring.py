#!/usr/bin/env python3
"""Sample a damped spring into a CSS linear() easing.  spring.py <response_s> <damping_ratio> [points]
Response is the period of the undamped spring (Apple's SwiftUI .spring(response:dampingFraction:)); the curve is cut
where it has settled within 0.1% and normalised to that duration, so the transition-duration sets the overall length."""
import math, sys
def spring(response, zeta, n=24):
    w0 = 2 * math.pi / response
    def x(t):
        if zeta < 1:
            wd = w0 * math.sqrt(1 - zeta * zeta)
            return 1 - math.exp(-zeta * w0 * t) * (math.cos(wd * t) + zeta * w0 / wd * math.sin(wd * t))
        return 1 - math.exp(-w0 * t) * (1 + w0 * t)
    T, dt = 0.0, 0.001
    last = 0.0
    while True:
        T += dt
        if all(abs(1 - x(T + k * dt * 20)) < 1e-3 for k in range(10)): break
    pts = [round(x(T * i / n), 3) for i in range(n + 1)]
    pts[0], pts[-1] = 0, 1
    return 'linear(' + ','.join(('%g' % p) for p in pts) + ')', T
if __name__ == '__main__':
    r = float(sys.argv[1]) if len(sys.argv) > 1 else .5
    z = float(sys.argv[2]) if len(sys.argv) > 2 else 1
    s, T = spring(r, z, int(sys.argv[3]) if len(sys.argv) > 3 else 24)
    print(s); print('settles in %.0f ms' % (T * 1000), file=sys.stderr)
