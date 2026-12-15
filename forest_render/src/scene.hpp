// scene.hpp — forest world: trees, road, grid, backdrop hills.
#pragma once
#include "common.hpp"
#include <vector>

// ---- primitives ----
enum PrimType : u8 { PRIM_CYL = 0, PRIM_ELL = 1, PRIM_BOX = 2 };  // cylinder(truncated), ellipsoid, box

struct Prim {
    u8 type;         // PrimType
    u8 material;     // 0 bark, 1 foliage(cutout), 2 rock, 3 birch bark, 4 foliage bright
    float yaw;       // for box rotation
    Vec3 c;          // center (cyl: base center)
    Vec3 r;          // cyl: (r0, r1, h) ; ell: radii ; box: half extents
    float cut;       // foliage cutout threshold
};

struct Tree {
    Vec3 pos;
    float scale;
    int prim_start, prim_count;
    u8 type;
};

struct Hill {
    float x, z, w, h;  // gaussian-ish ridge lump
};

class Scene {
public:
    std::vector<Prim> prims;
    std::vector<Tree> trees;
    std::vector<Hill> hills;

    // spatial grid over full driving path
    static constexpr float CELL = 8.0f;
    static constexpr float GX0 = -80.0f, GZ0 = -40.0f;
    static constexpr int GNX = 20, GNZ = 96;   // x:[-80,80] z:[-40,728]
    std::vector<i32> cell_head;               // index into cell_next, -1
    std::vector<i32> cell_next;
    std::vector<i32> cell_prim;               // prim index per node

    void build(const Config& cfg) {
        u32 seed = 20261215u;
        float z_end = cfg.z0 + cfg.speed * (cfg.frames / (float)cfg.fps) + 80.0f;

        // --- distant hills (backdrop ridges) ---
        u32 hs = 777u;
        for (int i = 0; i < 26; i++) {
            Hill h;
            h.z = 250.0f + (rng_float(hs) * 900.0f);
            h.x = (rng_float(hs) - 0.5f) * 900.0f;
            h.w = 90.0f + rng_float(hs) * 220.0f;
            h.h = 25.0f + rng_float(hs) * 75.0f;
            hills.push_back(h);
        }

        // --- trees ---
        float z = GZ0 + 4.0f;
        int tree_id = 0;
        while (z < z_end) {
            int per_row = 13;
            for (int k = 0; k < per_row; k++) {
                // lateral distance biased toward the road, tail to 75m
                float rr = rng_float(seed);
                float side = (rng_float(seed) < 0.5f) ? -1.0f : 1.0f;
                float lat = ROAD_HALF_W + 2.5f + std::pow(rr, 1.7f) * 60.0f;
                float rz = z + rng_float(seed) * 12.0f;
                float rx = road_x(rz) + side * lat;
                if (rng_float(seed) < 0.30f) continue;
                add_tree(rx, rz, seed, tree_id);
                tree_id++;
            }
            z += 12.0f;
        }
        // a few hero giants close to the road for drama
        for (int i = 0; i < 10; i++) {
            float rz = cfg.z0 + 40.0f + i * 60.0f + rng_float(seed) * 30.0f;
            float side = (i & 1) ? 1.0f : -1.0f;
            float rx = road_x(rz) + side * (ROAD_HALF_W + 5.0f + rng_float(seed) * 5.0f);
            add_tree(rx, rz, seed, tree_id, /*giant=*/true);
            tree_id++;
        }

        // --- build grid of prims ---
        cell_head.assign(GNX * GNZ, -1);
        cell_next.clear();
        cell_prim.clear();
        for (size_t p = 0; p < prims.size(); p++) {
            const Prim& pr = prims[p];
            float ex, ey, ez;
            prim_extent(pr, ex, ey, ez);
            int x0 = cell_i(pr.c.x - ex, GX0, GNX), x1 = cell_i(pr.c.x + ex, GX0, GNX);
            int z0 = cell_i(pr.c.z - ez, GZ0, GNZ), z1 = cell_i(pr.c.z + ez, GZ0, GNZ);
            for (int cz = z0; cz <= z1; cz++)
                for (int cx = x0; cx <= x1; cx++) {
                    int cell = cz * GNX + cx;
                    cell_next.push_back(cell_head[cell]);
                    cell_head[cell] = (i32)cell_prim.size();
                    cell_prim.push_back((i32)p);
                }
        }
    }

    static int cell_i(float v, float origin, int n) {
        int i = (int)std::floor((v - origin) / CELL);
        return i < 0 ? 0 : (i >= n ? n - 1 : i);
    }

    void prim_extent(const Prim& pr, float& ex, float& ey, float& ez) const {
        if (pr.type == PRIM_CYL) {
            float rmax = std::max(pr.r.x, pr.r.y) * 1.15f + 0.3f;
            ex = rmax; ez = rmax; ey = pr.r.z * 0.5f + 0.3f;
        } else if (pr.type == PRIM_ELL) {
            ex = pr.r.x * 1.1f + 0.3f; ey = pr.r.y * 1.1f + 0.3f; ez = pr.r.z * 1.1f + 0.3f;
        } else {
            ex = pr.r.x + 0.3f; ey = pr.r.y + 0.3f; ez = pr.r.z + 0.3f;
        }
    }

    void add_tree(float x, float z, u32& seed, int id, bool giant = false) {
        Tree t;
        t.pos = {x, 0.0f, z};
        t.prim_start = (int)prims.size();
        float r1 = rng_float(seed);
        if (giant || r1 < 0.16f) build_giant(t, seed, giant);
        else if (r1 < 0.55f) build_pine(t, seed);
        else if (r1 < 0.78f) build_birch(t, seed);
        else build_oak(t, seed);
        t.prim_count = (int)prims.size() - t.prim_start;
        t.scale = 1.0f;
        trees.push_back(t);
    }

    // giant sequoia-like: massive tapering trunk, high small crown
    void build_giant(Tree& t, u32& seed, bool huge) {
        float h = huge ? (38.0f + rng_float(seed) * 14.0f) : (30.0f + rng_float(seed) * 10.0f);
        float r0 = huge ? (1.5f + rng_float(seed) * 0.9f) : (1.0f + rng_float(seed) * 0.5f);
        t.type = 3;
        Prim p;
        p.type = PRIM_CYL; p.material = 0; p.yaw = 0;
        p.c = t.pos; p.r = {r0, r0 * 0.45f, h * 0.82f}; p.cut = 0;
        prims.push_back(p);
        // high crown: few big ellipsoids
        int n = 3 + (int)(rng_float(seed) * 3.0f);
        for (int i = 0; i < n; i++) {
            Prim e;
            e.type = PRIM_ELL; e.material = 1; e.yaw = 0;
            float fy = h * (0.68f + 0.30f * (i / (float)n) + rng_float(seed) * 0.05f);
            float rad = r0 * (4.2f - 2.0f * (i / (float)n)) * (0.8f + rng_float(seed) * 0.6f);
            e.c = {t.pos.x + (rng_float(seed) - 0.5f) * rad, fy,
                   t.pos.z + (rng_float(seed) - 0.5f) * rad};
            e.r = {rad * (0.85f + rng_float(seed) * 0.4f), rad * (0.55f + rng_float(seed) * 0.3f), rad * (0.85f + rng_float(seed) * 0.4f)};
            e.cut = 0.34f;
            prims.push_back(e);
        }
    }

    // pine/spruce: straight trunk + stacked needle ellipsoids
    void build_pine(Tree& t, u32& seed) {
        float h = 16.0f + rng_float(seed) * 16.0f;
        float r0 = 0.26f + rng_float(seed) * 0.22f;
        t.type = 0;
        Prim p;
        p.type = PRIM_CYL; p.material = 0; p.yaw = 0;
        p.c = t.pos; p.r = {r0, r0 * 0.55f, h * 0.42f}; p.cut = 0;
        prims.push_back(p);
        int n = 4 + (int)(rng_float(seed) * 3.0f);
        float crown_bot = h * 0.34f;
        for (int i = 0; i < n; i++) {
            float f = i / (float)(n - 1);
            Prim e;
            e.type = PRIM_ELL; e.material = 1; e.yaw = 0;
            float fy = lerpf(crown_bot, h * 0.97f, f);
            float rad = lerpf(h * 0.21f, h * 0.045f, f) * (0.8f + rng_float(seed) * 0.5f);
            e.c = {t.pos.x + (rng_float(seed) - 0.5f) * rad * 0.5f, fy,
                   t.pos.z + (rng_float(seed) - 0.5f) * rad * 0.5f};
            e.r = {rad * (0.8f + rng_float(seed) * 0.45f), lerpf(h * 0.17f, h * 0.07f, f), rad * (0.8f + rng_float(seed) * 0.45f)};
            e.cut = 0.36f;
            prims.push_back(e);
        }
    }

    // birch: slim light trunk, sparse airy crown
    void build_birch(Tree& t, u32& seed) {
        float h = 11.0f + rng_float(seed) * 9.0f;
        float r0 = 0.13f + rng_float(seed) * 0.09f;
        t.type = 1;
        Prim p;
        p.type = PRIM_CYL; p.material = 3; p.yaw = 0;
        p.c = t.pos; p.r = {r0, r0 * 0.8f, h * 0.62f}; p.cut = 0;
        prims.push_back(p);
        int n = 3 + (int)(rng_float(seed) * 3.0f);
        for (int i = 0; i < n; i++) {
            Prim e;
            e.type = PRIM_ELL; e.material = 4; e.yaw = 0;
            float fy = h * (0.55f + 0.42f * rng_float(seed));
            float rad = h * (0.14f + rng_float(seed) * 0.13f);
            float ang = rng_float(seed) * 6.28318f;
            float dd = rng_float(seed) * h * 0.10f;
            e.c = {t.pos.x + std::cos(ang) * dd, fy, t.pos.z + std::sin(ang) * dd};
            e.r = {rad, rad * (0.6f + rng_float(seed) * 0.35f), rad};
            e.cut = 0.40f;
            prims.push_back(e);
        }
    }

    // oak/deciduous: shorter thick trunk, wide blob crown
    void build_oak(Tree& t, u32& seed) {
        float h = 12.0f + rng_float(seed) * 9.0f;
        float r0 = 0.38f + rng_float(seed) * 0.30f;
        t.type = 2;
        Prim p;
        p.type = PRIM_CYL; p.material = 0; p.yaw = 0;
        p.c = t.pos; p.r = {r0, r0 * 0.7f, h * 0.48f}; p.cut = 0;
        prims.push_back(p);
        int n = 5 + (int)(rng_float(seed) * 4.0f);
        for (int i = 0; i < n; i++) {
            Prim e;
            e.type = PRIM_ELL; e.material = 1; e.yaw = 0;
            float fy = h * (0.50f + 0.45f * rng_float(seed));
            float rad = h * (0.20f + rng_float(seed) * 0.17f);
            float ang = rng_float(seed) * 6.28318f;
            float dd = rng_float(seed) * h * 0.22f;
            e.c = {t.pos.x + std::cos(ang) * dd, fy, t.pos.z + std::sin(ang) * dd};
            e.r = {rad * (0.8f + rng_float(seed) * 0.5f), rad * (0.62f + rng_float(seed) * 0.3f), rad * (0.8f + rng_float(seed) * 0.5f)};
            e.cut = 0.37f;
            prims.push_back(e);
        }
    }
};

// sun setup: low sunset, front-left
inline Vec3 sun_dir() {  // direction TOWARD the sun
    return normalize(Vec3(-0.47f, 0.160f, 0.84f));
}
inline Vec3 sun_color() {  // HDR radiance
    return Vec3(1.00f, 0.45f, 0.16f) * 6.5f;
}

// backdrop hills silhouette height at (x, z-direction far point)
inline float hills_height(const Scene& sc, float x, float z) {
    float h = -1e9f;
    for (const Hill& hh : sc.hills) {
        float dx = (x - hh.x) / hh.w;
        float dz = (z - hh.z) / (hh.w * 1.6f);
        float d2 = dx * dx + dz * dz;
        if (d2 < 4.0f) {
            float v = hh.h * std::exp(-d2 * 1.2f);
            if (v > h) h = v;
        }
    }
    return h;
}
