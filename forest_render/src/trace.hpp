// trace.hpp — ray/primitive intersection, grid DDA, primary trace, shadow rays.
#pragma once
#include "scene.hpp"

struct Hit {
    float t;
    Vec3 p, n;
    int prim;        // primitive index, -1 ground, -2 sky/hills
    int material;
    float u, v;      // local coords for shading (cyl angle / height, etc.)
};

// ---- intersection tests ----
// cylinder with base at c, radii r0(bottom) r1(top), height h; axis +Y
inline bool hit_cyl(const Prim& pr, const Vec3& ro, const Vec3& rd, float tmin, float tmax, float& tOut, float& uOut, float& vOut) {
    float r0 = pr.r.x, r1 = pr.r.y, h = pr.r.z;
    float ox = ro.x - pr.c.x, oz = ro.z - pr.c.z;
    // linear radius: r(y) = r0 + (r1-r0)*y/h
    float k = (r1 - r0) / h;
    // quadratic in t: (o + t d) projected... solve for r(t)^2 = x^2+z^2
    // y(t) = oy + t*dy must be in [0,h] checked after
    float oy = ro.y - pr.c.y;
    float a = rd.x * rd.x + rd.z * rd.z - k * k * rd.y * rd.y;
    float b = ox * rd.x + oz * rd.z - k * (k * oy + r0) * rd.y;
    float c = ox * ox + oz * oz - (k * oy + r0) * (k * oy + r0);
    float t = tmax;
    bool found = false;
    if (std::fabs(a) > 1e-7f) {
        float disc = b * b - a * c;
        if (disc < 0) return false;
        float sq = std::sqrt(disc);
        float t1 = (-b - sq) / a;
        float t2 = (-b + sq) / a;
        float tt = t1;
        if (tt < tmin || tt > tmax) { tt = t2; if (tt < tmin || tt > tmax) return false; }
        t = tt;
        found = true;
    } else if (std::fabs(b) > 1e-9f) {
        t = -c / b;
        if (t < tmin || t > tmax) return false;
        found = true;
    } else {
        return false;
    }
    float y = oy + t * rd.y;
    if (y < 0.0f || y > h) return false;
    // caps
    float rr = r0 + k * y;
    // side normal
    float px = ox + t * rd.x, pz = oz + t * rd.z;
    float inv = 1.0f / std::max(rr, 1e-4f);
    Vec3 n = normalize(Vec3(px * inv, k, pz * inv));
    tOut = t;
    uOut = std::atan2(pz, px);
    vOut = y / h;
    // cap test: if ray origin inside column and heading up beyond h? simple: check if side t valid else caps
    // top cap
    if (k != 0 || true) {
        float tc = (h - oy) / rd.y;
        if (rd.y != 0 && tc > tmin && tc < t) {
            float cx = ox + tc * rd.x, cz = oz + tc * rd.z;
            float rtop = r1;
            if (cx * cx + cz * cz <= rtop * rtop) {
                tOut = tc; n = {0, 1, 0}; vOut = 1.0f; uOut = std::atan2(cz, cx);
                return true;
            }
        }
    }
    (void)rr;
    return found;
}

inline bool hit_ell(const Prim& pr, const Vec3& ro, const Vec3& rd, float tmin, float tmax, float& tOut, float nOut[3]) {
    Vec3 o = { (ro.x - pr.c.x) / pr.r.x, (ro.y - pr.c.y) / pr.r.y, (ro.z - pr.c.z) / pr.r.z };
    Vec3 d = { rd.x / pr.r.x, rd.y / pr.r.y, rd.z / pr.r.z };
    float a = dot(d, d), b = dot(o, d), c = dot(o, o) - 1.0f;
    float disc = b * b - a * c;
    if (disc < 0) return false;
    float sq = std::sqrt(disc);
    float t = (-b - sq) / a;
    if (t < tmin) { t = (-b + sq) / a; if (t < tmin || t > tmax) return false; }
    else if (t > tmax) return false;
    tOut = t;
    Vec3 p = o + d * t;
    Vec3 n = normalize(Vec3(p.x / pr.r.x, p.y / pr.r.y, p.z / pr.r.z));
    nOut[0] = n.x; nOut[1] = n.y; nOut[2] = n.z;
    return true;
}

inline bool hit_box(const Prim& pr, const Vec3& ro, const Vec3& rd, float tmin, float tmax, float& tOut, float nOut[3]) {
    // rotate ray into box space (yaw about Y at center)
    float cy = std::cos(-pr.yaw), sy = std::sin(-pr.yaw);
    Vec3 o = ro - pr.c;
    Vec3 o2 = { o.x * cy - o.z * sy, o.y, o.x * sy + o.z * cy };
    Vec3 d2 = { rd.x * cy - rd.z * sy, rd.y, rd.x * sy + rd.z * cy };
    float t1 = (-pr.r.x - o2.x) / d2.x, t2 = (pr.r.x - o2.x) / d2.x;
    float t3 = (-pr.r.y - o2.y) / d2.y, t4 = (pr.r.y - o2.y) / d2.y;
    float t5 = (-pr.r.z - o2.z) / d2.z, t6 = (pr.r.z - o2.z) / d2.z;
    float tmin_ = std::max(std::max(std::min(t1, t2), std::min(t3, t4)), std::min(t5, t6));
    float tmax_ = std::min(std::min(std::max(t1, t2), std::max(t3, t4)), std::max(t5, t6));
    if (tmax_ < 0 || tmin_ > tmax_ || tmax_ < tmin || tmin_ > tmax) return false;
    float t = tmin_ > tmin ? tmin_ : tmax_;
    if (t < tmin || t > tmax) return false;
    // normal
    Vec3 p = o2 + d2 * t;
    float ax = std::fabs(p.x) / pr.r.x, ay = std::fabs(p.y) / pr.r.y, az = std::fabs(p.z) / pr.r.z;
    Vec3 nl = {0, 0, 0};
    if (ax > ay && ax > az) nl.x = p.x > 0 ? 1.0f : -1.0f;
    else if (ay > az) nl.y = p.y > 0 ? 1.0f : -1.0f;
    else nl.z = p.z > 0 ? 1.0f : -1.0f;
    // back to world
    float cw = std::cos(pr.yaw), sw = std::sin(pr.yaw);
    nOut[0] = nl.x * cw - nl.z * sw;
    nOut[1] = nl.y;
    nOut[2] = nl.x * sw + nl.z * cw;
    tOut = t;
    return true;
}

inline void slab(float o, float d, float lo, float hi, float& a, float& b) {
    if (std::fabs(d) < 1e-9f) {
        if (o < lo || o > hi) { a = 1e30f; b = -1e30f; }
        return;
    }
    float inv = 1.0f / d;
    float t0 = (lo - o) * inv, t1 = (hi - o) * inv;
    if (t0 > t1) std::swap(t0, t1);
    if (t0 > a) a = t0;
    if (t1 < b) b = t1;
}

// AABB slab for prim (for DDA rejection)
inline bool prim_aabb(const Prim& pr, const Vec3& ro, const Vec3& rd, float tmin, float tmax, float& tEnter, float& tExit) {
    float ex, ey, ez;
    if (pr.type == PRIM_CYL) {
        float rmax = std::max(pr.r.x, pr.r.y) * 1.1f;
        ex = rmax; ez = rmax; ey = pr.r.z;
        // box from c.y to c.y+ey
        float y0 = pr.c.y, y1 = pr.c.y + ey;
        float x0 = pr.c.x - ex, x1 = pr.c.x + ex;
        float z0 = pr.c.z - ez, z1 = pr.c.z + ez;
        float a = -1e30f, b = 1e30f;
        slab(ro.x, rd.x, x0, x1, a, b);
        slab(ro.y, rd.y, y0, y1, a, b);
        slab(ro.z, rd.z, z0, z1, a, b);
        if (a > b || b < tmin || a > tmax) return false;
        tEnter = std::max(a, tmin); tExit = std::min(b, tmax);
        return tExit > tEnter;
    } else if (pr.type == PRIM_ELL) {
        ex = pr.r.x; ey = pr.r.y; ez = pr.r.z;
        float a = -1e30f, b = 1e30f;
        slab(ro.x, rd.x, pr.c.x - ex, pr.c.x + ex, a, b);
        slab(ro.y, rd.y, pr.c.y - ey, pr.c.y + ey, a, b);
        slab(ro.z, rd.z, pr.c.z - ez, pr.c.z + ez, a, b);
        if (a > b || b < tmin || a > tmax) return false;
        tEnter = std::max(a, tmin); tExit = std::min(b, tmax);
        return tExit > tEnter;
    } else {
        float cy = std::cos(pr.yaw), sy = std::sin(pr.yaw);
        // conservative: extent = |R| * half
        ex = std::fabs(cy) * pr.r.x + std::fabs(sy) * pr.r.z;
        ez = std::fabs(sy) * pr.r.x + std::fabs(cy) * pr.r.z;
        ey = pr.r.y;
        float a = -1e30f, b = 1e30f;
        slab(ro.x, rd.x, pr.c.x - ex, pr.c.x + ex, a, b);
        slab(ro.y, rd.y, pr.c.y - ey, pr.c.y + ey, a, b);
        slab(ro.z, rd.z, pr.c.z - ez, pr.c.z + ez, a, b);
        if (a > b || b < tmin || a > tmax) return false;
        tEnter = std::max(a, tmin); tExit = std::min(b, tmax);
        return tExit > tEnter;
    }
}

// foliage cutout: returns true if ray passes through (leaf gap)
inline bool foliage_cutout(const Prim& pr, const Vec3& p, float t) {
    float f = fbm3(p * 3.1f, 3);
    float edge = 0.5f + 0.5f * std::sin(t * 0.7f);
    return (f * 0.85f + 0.15f * edge) < pr.cut;
}

// ---- scene grid walk: test all prims near ray ----
// returns nearest hit; cutout foliage continues the ray
inline bool trace_prims(const Scene& sc, Vec3 ro, Vec3 rd, float tmin, float tmax, Hit& hit, u32 seed0) {
    bool any = false;
    // DDA through grid
    float tEnter = 0, tExit = 0;
    int cx = Scene::cell_i(ro.x, Scene::GX0, Scene::GNX);
    int cz = Scene::cell_i(ro.z, Scene::GZ0, Scene::GNZ);
    int stepX = rd.x > 0 ? 1 : -1, stepZ = rd.z > 0 ? 1 : -1;
    float invDx = (std::fabs(rd.x) > 1e-9f) ? 1.0f / rd.x : 1e30f;
    float invDz = (std::fabs(rd.z) > 1e-9f) ? 1.0f / rd.z : 1e30f;
    float nextX = (Scene::GX0 + (cx + (stepX > 0 ? 1 : 0)) * Scene::CELL - ro.x) * invDx;
    float nextZ = (Scene::GZ0 + (cz + (stepZ > 0 ? 1 : 0)) * Scene::CELL - ro.z) * invDz;
    float tCell = 0.0f;
    int guard = 0;
    u32 seed = seed0;

    while (guard++ < 120) {
        // visit cell
        if (cx >= 0 && cx < Scene::GNX && cz >= 0 && cz < Scene::GNZ) {
            i32 idx = sc.cell_head[cz * Scene::GNX + cx];
            while (idx >= 0) {
                i32 pi = sc.cell_prim[idx];
                const Prim& pr = sc.prims[pi];
                float a, b;
                if (prim_aabb(pr, ro, rd, tmin, tmax, a, b)) {
                    float t; float u = 0, v = 0; float nn[3];
                    bool h = false;
                    if (pr.type == PRIM_CYL) h = hit_cyl(pr, ro, rd, std::max(tmin, a), std::min(tmax, b), t, u, v);
                    else if (pr.type == PRIM_ELL) h = hit_ell(pr, ro, rd, std::max(tmin, a), std::min(tmax, b), t, nn);
                    else h = hit_box(pr, ro, rd, std::max(tmin, a), std::min(tmax, b), t, nn);
                    if (h && t < tmax) {
                        Vec3 p = ro + rd * t;
                        if (pr.material == 1 || pr.material == 4) {
                            // foliage cutout — maybe transparent
                            if (foliage_cutout(pr, p, t)) {
                                // pass through: continue beyond
                                if (t > tmin) tmin = t + 0.02f;
                            } else {
                                hit.t = t; hit.p = p;
                                if (pr.type == PRIM_CYL) hit.n = normalize(Vec3(p.x - pr.c.x, 0.35f * (pr.r.x - pr.r.y), p.z - pr.c.z));
                                else if (pr.type == PRIM_ELL) hit.n = normalize(Vec3(nn[0], nn[1], nn[2]));
                                else hit.n = Vec3(nn[0], nn[1], nn[2]);
                                hit.prim = pi; hit.material = pr.material; hit.u = u; hit.v = v;
                                tmax = t; any = true;
                            }
                        } else {
                            hit.t = t; hit.p = p;
                            if (pr.type == PRIM_CYL) {
                                Vec3 nrm = normalize(Vec3(p.x - pr.c.x, (pr.r.x - pr.r.y) * 0.5f, p.z - pr.c.z));
                                hit.n = nrm;
                            } else if (pr.type == PRIM_ELL) hit.n = normalize(Vec3(nn[0], nn[1], nn[2]));
                            else hit.n = Vec3(nn[0], nn[1], nn[2]);
                            hit.prim = pi; hit.material = pr.material; hit.u = u; hit.v = v;
                            tmax = t; any = true;
                        }
                    }
                }
                idx = sc.cell_next[idx];
            }
        }
        if (tCell > tmax) break;
        // advance
        if (nextX < nextZ) {
            tCell = nextX; nextX += std::fabs(Scene::CELL * invDx); cx += stepX;
        } else {
            tCell = nextZ; nextZ += std::fabs(Scene::CELL * invDz); cz += stepZ;
        }
        if (tCell > tmax) break;
        if (cx < -1 || cx > Scene::GNX || cz < -1 || cz > Scene::GNZ) break;
    }
    return any;
}

// ---- shadow toward sun: true if lit ----
inline bool sun_shadow(const Scene& sc, Vec3 ro, Vec3 rd, float maxdist) {
    float tmin = 0.05f, tmax = maxdist;
    int cx = Scene::cell_i(ro.x, Scene::GX0, Scene::GNX);
    int cz = Scene::cell_i(ro.z, Scene::GZ0, Scene::GNZ);
    int stepX = rd.x > 0 ? 1 : -1, stepZ = rd.z > 0 ? 1 : -1;
    float invDx = (std::fabs(rd.x) > 1e-9f) ? 1.0f / rd.x : 1e30f;
    float invDz = (std::fabs(rd.z) > 1e-9f) ? 1.0f / rd.z : 1e30f;
    float nextX = (Scene::GX0 + (cx + (stepX > 0 ? 1 : 0)) * Scene::CELL - ro.x) * invDx;
    float nextZ = (Scene::GZ0 + (cz + (stepZ > 0 ? 1 : 0)) * Scene::CELL - ro.z) * invDz;
    float tCell = 0.0f;
    int guard = 0;
    while (guard++ < 64) {
        if (cx >= 0 && cx < Scene::GNX && cz >= 0 && cz < Scene::GNZ) {
            i32 idx = sc.cell_head[cz * Scene::GNX + cx];
            while (idx >= 0) {
                i32 pi = sc.cell_prim[idx];
                const Prim& pr = sc.prims[pi];
                float a, b;
                if (prim_aabb(pr, ro, rd, tmin, tmax, a, b)) {
                    float t; float u, v; float nn[3];
                    bool h = false;
                    if (pr.type == PRIM_CYL) h = hit_cyl(pr, ro, rd, std::max(tmin, a), std::min(tmax, b), t, u, v);
                    else if (pr.type == PRIM_ELL) h = hit_ell(pr, ro, rd, std::max(tmin, a), std::min(tmax, b), t, nn);
                    else h = hit_box(pr, ro, rd, std::max(tmin, a), std::min(tmax, b), t, nn);
                    if (h && t < tmax) {
                        if (pr.material == 1 || pr.material == 4) {
                            Vec3 p = ro + rd * t;
                            if (foliage_cutout(pr, p, t)) {
                                tmin = t + 0.05f;
                            } else {
                                return false;
                            }
                        } else {
                            return false;
                        }
                    }
                }
                idx = sc.cell_next[idx];
            }
        }
        if (tCell > tmax) break;
        if (nextX < nextZ) { tCell = nextX; nextX += std::fabs(Scene::CELL * invDx); cx += stepX; }
        else { tCell = nextZ; nextZ += std::fabs(Scene::CELL * invDz); cz += stepZ; }
        if (tCell > tmax) break;
        if (cx < -1 || cx > Scene::GNX || cz < -1 || cz > Scene::GNZ) break;
    }
    return true;
}

// full primary trace: prims + ground plane
inline bool trace_scene(const Scene& sc, const Vec3& ro, const Vec3& rd, float tmin, float tmax, Hit& hit, u32 seed) {
    bool any = trace_prims(sc, ro, rd, tmin, tmax, hit, seed);
    float cur_max = any ? hit.t : tmax;
    // ground plane y=0
    if (rd.y < -1e-6f) {
        float tg = -ro.y / rd.y;
        if (tg > tmin && tg < cur_max) {
            hit.t = tg;
            hit.p = ro + rd * tg;
            hit.n = {0, 1, 0};
            hit.prim = -1; hit.material = 10; hit.u = hit.p.x; hit.v = hit.p.z;
            any = true;
            cur_max = tg;
        }
    }
    (void)cur_max;
    return any;
}
