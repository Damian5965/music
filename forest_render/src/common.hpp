// common.hpp — math, RNG, noise, tonemap. Custom renderer core.
#pragma once
#include <cmath>
#include <cstdint>
#include <cstring>
#include <cstdio>
#include <cstdlib>
#include <algorithm>

// ---------------- basic types ----------------
using u32 = uint32_t;
using u64 = uint64_t;
using u8 = uint8_t;
using i32 = int32_t;

struct Vec2 { float x, y; };
struct Vec3 {
    float x, y, z;
    Vec3() : x(0), y(0), z(0) {}
    Vec3(float a) : x(a), y(a), z(a) {}
    Vec3(float a, float b, float c) : x(a), y(b), z(c) {}
    Vec3 operator+(const Vec3& o) const { return {x + o.x, y + o.y, z + o.z}; }
    Vec3 operator-(const Vec3& o) const { return {x - o.x, y - o.y, z - o.z}; }
    Vec3 operator*(const Vec3& o) const { return {x * o.x, y * o.y, z * o.z}; }
    Vec3 operator*(float s) const { return {x * s, y * s, z * s}; }
    Vec3 operator/(float s) const { float i = 1.0f / s; return {x * i, y * i, z * i}; }
    Vec3 operator-() const { return {-x, -y, -z}; }
    Vec3& operator+=(const Vec3& o) { x += o.x; y += o.y; z += o.z; return *this; }
    Vec3& operator*=(const Vec3& o) { x *= o.x; y *= o.y; z *= o.z; return *this; }
    Vec3& operator*=(float s) { x *= s; y *= s; z *= s; return *this; }
};
inline Vec3 operator*(float s, const Vec3& v) { return v * s; }

inline float dot(const Vec3& a, const Vec3& b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
inline Vec3 cross(const Vec3& a, const Vec3& b) {
    return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x};
}
inline float length(const Vec3& v) { return std::sqrt(dot(v, v)); }
inline float length2(const Vec3& v) { return dot(v, v); }
inline Vec3 normalize(const Vec3& v) { float l = length(v); return l > 1e-20f ? v / l : Vec3(0, 1, 0); }
inline Vec3 lerp(const Vec3& a, const Vec3& b, float t) { return a + (b - a) * t; }
inline float clampf(float v, float a, float b) { return v < a ? a : (v > b ? b : v); }
inline float lerpf(float a, float b, float t) { return a + (b - a) * t; }
inline float smoothstepf(float e0, float e1, float x) {
    float t = clampf((x - e0) / (e1 - e0), 0.0f, 1.0f);
    return t * t * (3.0f - 2.0f * t);
}
inline Vec3 reflect_dir(const Vec3& d, const Vec3& n) { return d - n * (2.0f * dot(d, n)); }
inline float maxc(const Vec3& v) { return std::max(v.x, std::max(v.y, v.z)); }

// ---------------- RNG (per pixel per frame) ----------------
inline u32 hash_u32(u32 x) {
    x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16;
    return x;
}
inline u32 rng_next(u32& s) {
    s ^= s << 13; s ^= s >> 17; s ^= s << 5; return s;
}
inline float rng_float(u32& s) {  // [0,1)
    return (rng_next(s) >> 8) * (1.0f / 16777216.0f);
}

// ---------------- noise ----------------
inline u32 ihash(int x, int y, int z) {
    u32 h = (u32)x * 0x8da6b343u ^ (u32)y * 0xd8163841u ^ (u32)z * 0xcb1ab31fu;
    h = hash_u32(h);
    return h;
}
inline float hashf(int x, int y, int z) { return (ihash(x, y, z) >> 8) * (1.0f / 16777216.0f); }

// fast 3D value noise, trilinear
inline float vnoise(float x, float y, float z) {
    int ix = (int)std::floor(x), iy = (int)std::floor(y), iz = (int)std::floor(z);
    float fx = x - ix, fy = y - iy, fz = z - iz;
    fx = fx * fx * (3.0f - 2.0f * fx); fy = fy * fy * (3.0f - 2.0f * fy); fz = fz * fz * (3.0f - 2.0f * fz);
    float c[2][2][2];
    for (int dz = 0; dz < 2; dz++)
        for (int dy = 0; dy < 2; dy++)
            for (int dx = 0; dx < 2; dx++)
                c[dz][dy][dx] = hashf(ix + dx, iy + dy, iz + dz);
    float x00 = lerpf(c[0][0][0], c[0][0][1], fx);
    float x10 = lerpf(c[0][1][0], c[0][1][1], fx);
    float x01 = lerpf(c[1][0][0], c[1][0][1], fx);
    float x11 = lerpf(c[1][1][0], c[1][1][1], fx);
    return lerpf(lerpf(x00, x10, fy), lerpf(x01, x11, fy), fz);
}
// fbm
inline float fbm2(float x, float z, int oct) {
    float a = 0.5f, s = 0.0f, f = 1.0f;
    for (int i = 0; i < oct; i++) { s += a * vnoise(x * f, 7.13f + i * 17.7f, z * f); a *= 0.5f; f *= 2.03f; }
    return s;
}
inline float fbm3(const Vec3& p, int oct) {
    float a = 0.5f, s = 0.0f; Vec3 f(1.0f);
    for (int i = 0; i < oct; i++) {
        s += a * vnoise(p.x * f.x, p.y * f.y + i * 13.1f, p.z * f.z);
        a *= 0.5f; f *= 2.02f;
    }
    return s;
}

// ---------------- road / world path (shared by camera & scene) ----------------
inline float road_x(float z) {
    return 7.0f * std::sin(z * 0.0080f) + 2.5f * std::sin(z * 0.0031f + 1.3f);
}
inline float road_dx(float z) {  // d(road_x)/dz
    return 7.0f * 0.0080f * std::cos(z * 0.0080f) + 2.5f * 0.0031f * std::cos(z * 0.0031f + 1.3f);
}
constexpr float ROAD_HALF_W = 3.6f;

// ---------------- color utils ----------------
inline Vec3 aces_tonemap(const Vec3& x) {
    // ACES fitted (Narkowicz)
    const float a = 2.51f, b = 0.03f, c = 2.43f, d = 0.59f, e = 0.14f;
    Vec3 r = { (x.x * (a * x.x + b)) / (x.x * (c * x.x + d) + e),
               (x.y * (a * x.y + b)) / (x.y * (c * x.y + d) + e),
               (x.z * (a * x.z + b)) / (x.z * (c * x.z + d) + e) };
    return { clampf(r.x, 0, 1), clampf(r.y, 0, 1), clampf(r.z, 0, 1) };
}
inline float srgb_encode(float c) {
    c = clampf(c, 0.0f, 1.0f);
    return c <= 0.0031308f ? 12.92f * c : 1.055f * std::pow(c, 1.0f / 2.4f) - 0.055f;
}

// ---------------- config ----------------
struct Config {
    int width = 1280;
    int height = 536;          // 2.39:1 cinematic
    int fps = 24;
    int frames = 960;          // 40 s
    int start_frame = 0;
    float speed = 16.5f;       // m/s (~60 km/h)
    float z0 = 40.0f;
    int ss = 1;                // spatial supersampling factor (1 or 2)
    int vol_scale = 2;         // volumetrics half-res divisor
    int quality = 2;           // 0 fast, 1 med, 2 high
    const char* out_dir = "frames";
    const char* preview_dir = "preview";
    int threads = 2;
    bool resume = true;
    float exposure = 1.0f;
    bool quiet = false;
};

// camera pose at time t (seconds)
struct CamPose {
    Vec3 pos;
    Vec3 fwd, right, up;
    float t;
};
// ---------------- camera ----------------
CamPose camera_at(float t, const Config& cfg) {
    CamPose cp;
    float z = cfg.z0 + cfg.speed * t;
    float x = road_x(z) + 0.25f * std::sin(t * 0.37f);          // gentle lane wander
    float dx = road_dx(z);
    float yaw = std::atan(dx);
    yaw += 0.014f * std::sin(t * 1.73f) + 0.009f * std::sin(t * 0.63f + 2.0f);
    float pitch = -0.075f + 0.007f * std::sin(t * 3.1f) + 0.005f * std::sin(t * 5.3f + 1.0f);
    float roll = 0.013f * std::sin(t * 1.13f + 0.5f) + 0.007f * std::sin(t * 2.6f);
    float y = 1.18f + 0.022f * std::sin(t * 7.3f) + 0.014f * std::sin(t * 11.7f + 2.0f);

    // basis from yaw/pitch (right-handed: right = up x fwd)
    float cy = std::cos(yaw), sy = std::sin(yaw);
    float cp_ = std::cos(pitch), sp = std::sin(pitch);
    Vec3 fwd = normalize(Vec3(sy * cp_, sp, cy * cp_));
    Vec3 right0 = normalize(cross(Vec3(0, 1, 0), fwd));
    Vec3 up0 = cross(fwd, right0);
    // roll around fwd
    float cr = std::cos(roll), sr = std::sin(roll);
    Vec3 right = right0 * cr + up0 * sr;
    Vec3 up = up0 * cr - right0 * sr;
    cp.pos = {x, y, z};
    cp.fwd = fwd; cp.right = right; cp.up = up;
    cp.t = t;
    return cp;
}

// shutter for motion blur: sub-frame span (seconds)
constexpr float SHUTTER = 0.5f / 24.0f;
