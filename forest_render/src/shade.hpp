// shade.hpp — sky, materials, lighting, car interior, volumetrics.
#pragma once
#include "trace.hpp"

// ---------------- sky ----------------
inline Vec3 sky_color(const Vec3& rd, const Vec3& S) {
    float up = clampf(rd.y, -0.05f, 1.0f);
    // sunset gradient
    Vec3 zenith(0.045f, 0.10f, 0.26f);
    Vec3 mid(0.22f, 0.28f, 0.42f);
    Vec3 horizon(1.15f, 0.52f, 0.22f);
    float t = std::pow(clampf(up, 0.0f, 1.0f), 0.42f);
    Vec3 col;
    if (t < 0.55f) col = lerp(horizon, mid, t / 0.55f);
    else col = lerp(mid, zenith, (t - 0.55f) / 0.45f);
    // below-horizon warm ground haze
    if (rd.y < 0) col = lerp(col, Vec3(0.45f, 0.30f, 0.20f), clampf(-rd.y * 6.0f, 0.0f, 1.0f));

    float cosang = dot(rd, S);
    // sun glow lobes
    float g1 = std::pow(std::max(cosang, 0.0f), 900.0f);    // near disc
    float g2 = std::pow(std::max(cosang, 0.0f), 40.0f);     // corona
    float g3 = std::pow(std::max(cosang, 0.0f), 6.0f);      // wide warm scatter
    col += Vec3(1.0f, 0.62f, 0.30f) * g2 * 3.0f;
    col += Vec3(1.0f, 0.48f, 0.18f) * g3 * 0.55f;
    // sun disc (angular radius ~0.53deg, slightly softened for lens)
    float disc = smoothstepf(0.99985f, 0.99997f, cosang);
    col += Vec3(1.0f, 0.72f, 0.42f) * disc * 90.0f;
    col += Vec3(1.0f, 0.55f, 0.25f) * g1 * 30.0f;
    return col;
}

// ---------------- exterior materials ----------------
struct Surf {
    Vec3 albedo;
    Vec3 n;
    float rough;      // spec power proxy
    float spec_k;
    float trans;      // foliage translucency amount
    float ao;
};

inline void perturb_n(Vec3& n, const Vec3& dp, float amt) {
    // finite-difference bump from scalar field gradient approx via noise offsets
    n = normalize(n + dp * amt);
}

inline Surf shade_surface(const Scene& sc, const Hit& h, const Vec3& rd) {
    Surf s;
    s.trans = 0; s.spec_k = 0.12f; s.rough = 24.0f; s.ao = 1.0f;
    s.n = h.n;
    s.albedo = Vec3(0.1f);

    if (h.material == 10) {
        // ---- ground: road / forest floor ----
        float dx = h.p.x - road_x(h.p.z);
        float adx = std::fabs(dx);
        float detail = vnoise(h.p.x * 6.0f, 0.0f, h.p.z * 6.0f);
        float detail2 = vnoise(h.p.x * 24.0f, 3.7f, h.p.z * 24.0f);
        // normal bumps
        float e = 0.06f;
        float b0 = fbm2(h.p.x * 1.4f, h.p.z * 1.4f, 3);
        float bx = fbm2((h.p.x + e) * 1.4f, h.p.z * 1.4f, 3);
        float bz = fbm2(h.p.x * 1.4f, (h.p.z + e) * 1.4f, 3);
        Vec3 bump = Vec3((bx - b0), 0.0f, (bz - b0)) * (1.0f / e);
        float road_m = 1.0f - smoothstepf(ROAD_HALF_W - 0.5f, ROAD_HALF_W + 1.2f, adx);
        if (road_m > 0.5f) {
            // dirt road: packed center, tire tracks, gravel
            float track = std::min(std::fabs(adx - 1.15f), std::fabs(adx - 2.6f));
            float track_m = 1.0f - smoothstepf(0.18f, 0.55f, track);
            float gravel = std::pow(detail2, 3.0f);
            Vec3 dirt(0.27f, 0.215f, 0.150f);
            Vec3 dark(0.20f, 0.155f, 0.115f);
            Vec3 col = lerp(dirt, dark, track_m * 0.75f);
            col *= 0.82f + 0.36f * detail;
            col = lerp(col, Vec3(0.40f, 0.35f, 0.29f), gravel * 0.35f);
            s.albedo = col;
            s.rough = 40.0f + 80.0f * gravel;
            s.spec_k = 0.06f + 0.22f * gravel;   // sparkle
            // stronger micro normal on road
            float g0 = vnoise(h.p.x * 30.0f, 11.0f, h.p.z * 30.0f);
            float gx = vnoise((h.p.x + 0.03f) * 30.0f, 11.0f, h.p.z * 30.0f);
            float gz = vnoise(h.p.x * 30.0f, 11.0f, (h.p.z + 0.03f) * 30.0f);
            bump += Vec3(gx - g0, 0, gz - g0) * (2.2f);
            // wheel-rut smooth compaction
            bump *= 1.0f - 0.5f * track_m;
        } else {
            // forest floor: needles, moss, leaves
            float moss = smoothstepf(0.45f, 0.75f, vnoise(h.p.x * 0.55f, 5.0f, h.p.z * 0.55f));
            float leaves = std::pow(vnoise(h.p.x * 9.0f, 21.0f, h.p.z * 9.0f), 5.0f);
            Vec3 floor_(0.085f, 0.070f, 0.048f);
            Vec3 moss_c(0.065f, 0.105f, 0.042f);
            Vec3 col = lerp(floor_, moss_c, moss);
            col = lerp(col, Vec3(0.30f, 0.16f, 0.055f), leaves * 0.8f);
            col *= 0.75f + 0.5f * detail;
            s.albedo = col;
            s.rough = 14.0f;
            s.spec_k = 0.05f;
            bump *= 1.6f;
        }
        s.n = normalize(Vec3(bump.x, 1.0f, bump.z) + s.n * 0.0f);
        s.n = normalize(s.n + Vec3(bump.x, 0, bump.z) * 0.35f);
        s.ao = 0.9f;
    } else if (h.material == 0 || h.material == 3) {
        // ---- bark ----
        const Prim& pr = sc.prims[h.prim];
        float ang = std::atan2(h.p.z - pr.c.z, h.p.x - pr.c.x);
        float v = h.v;
        if (h.material == 3) {
            // birch: white with dark dashes
            float streak = vnoise(ang * 3.0f, v * 40.0f, 7.0f);
            float dash = std::pow(vnoise(ang * 6.0f, v * 90.0f, 3.0f), 6.0f);
            Vec3 col(0.48f, 0.465f, 0.425f);
            col = lerp(col, Vec3(0.05f, 0.045f, 0.04f), dash * 1.4f);
            col *= 0.85f + 0.3f * streak;
            s.albedo = col;
            s.rough = 30.0f; s.spec_k = 0.10f;
        } else {
            float bark = vnoise(ang * 7.0f, v * 55.0f, 0.0f);
            float bark2 = vnoise(ang * 18.0f, v * 140.0f, 4.0f);
            Vec3 col(0.135f, 0.100f, 0.072f);
            if (pr.material == 0 && pr.r.x > 0.9f) col = Vec3(0.185f, 0.115f, 0.080f);  // giant sequoia reddish
            col *= 0.65f + 0.75f * bark;
            col *= 0.85f + 0.3f * bark2;
            s.albedo = col;
            s.rough = 22.0f; s.spec_k = 0.07f;
        }
        // bump along bark
        float e = 0.03f;
        float f0 = vnoise(ang * 9.0f, v * 60.0f, 1.0f);
        float f1 = vnoise((ang + e) * 9.0f, v * 60.0f, 1.0f);
        float f2 = vnoise(ang * 9.0f, (v + e) * 60.0f, 1.0f);
        Vec3 tang = normalize(cross(Vec3(0, 1, 0), s.n + Vec3(0, 0.001f, 0)));
        s.n = normalize(s.n + tang * (f1 - f0) * 4.0f + Vec3(0, 1, 0) * (f2 - f0) * 2.0f);
        s.ao = 0.55f + 0.45f * smoothstepf(0.0f, 0.15f, v);  // darker at base
    } else {
        // ---- foliage ----
        float leaf = vnoise(h.p.x * 5.5f, h.p.y * 5.5f, h.p.z * 5.5f);
        float leaf2 = vnoise(h.p.x * 16.0f, h.p.y * 16.0f, h.p.z * 16.0f);
        if (h.material == 4) {
            s.albedo = Vec3(0.16f, 0.20f, 0.07f) * (0.6f + 0.8f * leaf);
        } else {
            s.albedo = Vec3(0.055f, 0.115f, 0.040f) * (0.55f + 0.9f * leaf);
        }
        s.albedo *= 0.8f + 0.45f * leaf2;
        s.trans = 1.0f;
        s.rough = 12.0f; s.spec_k = 0.16f;
        // leafy normal detail
        float e = 0.09f;
        float g0 = vnoise(h.p.x * 9.0f, h.p.y * 9.0f, h.p.z * 9.0f);
        float gx = vnoise((h.p.x + e) * 9.0f, h.p.y * 9.0f, h.p.z * 9.0f);
        float gy = vnoise(h.p.x * 9.0f, (h.p.y + e) * 9.0f, h.p.z * 9.0f);
        float gz = vnoise(h.p.x * 9.0f, h.p.y * 9.0f, (h.p.z + e) * 9.0f);
        s.n = normalize(s.n + Vec3(gx - g0, gy - g0, gz - g0) * 5.0f);
        s.ao = 0.75f;
    }
    return s;
}

// ---------------- ambient sky probe ----------------
inline Vec3 ambient_sky(const Vec3& n) {
    float t = clampf(n.y * 0.5f + 0.5f, 0.0f, 1.0f);
    Vec3 up(0.30f, 0.42f, 0.66f);
    Vec3 dn(0.42f, 0.30f, 0.22f);   // warm bounce from ground
    return lerp(dn, up, t);
}

// ---------------- main exterior shade ----------------
inline Vec3 shade_exterior(const Scene& sc, const Hit& h, const Vec3& rd, const Vec3& S, u32 seed) {
    Surf s = shade_surface(sc, h, rd);
    float ndl = dot(s.n, S);   // toward sun

    // sun visibility
    float sh = 1.0f;
    if (ndl > -0.05f) {
        float maxd = clampf(20.0f + h.t * 0.5f, 30.0f, 110.0f);
        sh = sun_shadow(sc, h.p + s.n * 0.05f, S, maxd) ? 1.0f : 0.0f;
        // soft penumbra fake: partial when grazing
        sh = lerpf(sh, 1.0f, smoothstepf(0.0f, 0.18f, ndl) * 0.0f);
    }
    Vec3 sun = sun_color();
    float wrap = std::max(0.0f, (ndl + 0.15f) / 1.15f);
    Vec3 direct = sun * (wrap * sh);

    // foliage translucency (backlit glow)
    if (s.trans > 0) {
        float backlight = std::pow(std::max(dot(rd, S), 0.0f), 3.5f);
        float thin = 0.45f + 0.55f * std::max(0.0f, -ndl);
        direct += sun * s.albedo * (backlight * thin * 2.4f);
    }

    // ambient
    float skyvis = 0.5f + 0.5f * s.n.y;
    Vec3 amb = ambient_sky(s.n) * (0.62f + 0.50f * skyvis) * s.ao;

    // specular (sun)
    Vec3 hv = normalize(S - rd);
    float ndh = std::max(0.0f, dot(s.n, hv));
    float spec = std::pow(ndh, s.rough) * s.spec_k * sh * (ndl > 0.0f ? 1.0f : 0.0f);

    Vec3 col = s.albedo * (direct + amb) + sun * spec * 0.35f;

    // gentle ambient occlusion from nearby canopy darkness for ground under trees:
    if (h.material == 10) {
        float occ = 1.0f;
        // darken slightly along road edges where debris gathers
        float adx = std::fabs(h.p.x - road_x(h.p.z));
        if (adx > ROAD_HALF_W) occ = 0.92f;
        col *= occ;
    }
    return col;
}

// ---------------- backdrop hills (sky-occlusion) ----------------
inline bool hills_hit(const Scene& sc, const Vec3& ro, const Vec3& rd, float& tOut) {
    if (rd.y > 0.16f || rd.y < -0.002f) return false;
    // probe along ray
    const float probes[4] = {260.0f, 450.0f, 750.0f, 1150.0f};
    for (int i = 0; i < 4; i++) {
        float t = probes[i];
        Vec3 p = ro + rd * t;
        float hh = hills_height(sc, p.x, p.z);
        if (hh > -1e8f && p.y < hh) {
            // refine
            float lo = (i ? probes[i - 1] : 40.0f), hi = t;
            for (int k = 0; k < 8; k++) {
                float m = 0.5f * (lo + hi);
                Vec3 pm = ro + rd * m;
                if (pm.y < hills_height(sc, pm.x, pm.z)) hi = m; else lo = m;
            }
            tOut = hi;
            return true;
        }
    }
    return false;
}

// ---------------- car interior (camera space) ----------------
// eye at origin, looking +Z, +X right, +Y up. Left-hand-drive vehicle.
struct InteriorObj {
    static constexpr int MAXP = 64;
    Prim p[MAXP];
    int n = 0;
    void add_box(const Vec3& c, const Vec3& half, float yaw, u8 mat) {
        Prim& q = p[n++]; q.type = PRIM_BOX; q.material = mat; q.yaw = yaw; q.c = c; q.r = half; q.cut = 0;
    }
    void add_cyl(const Vec3& c, float r0, float r1, float h, u8 mat) {
        Prim& q = p[n++]; q.type = PRIM_CYL; q.material = mat; q.yaw = 0; q.c = c; q.r = {r0, r1, h}; q.cut = 0;
    }
    void add_ell(const Vec3& c, const Vec3& r, u8 mat) {
        Prim& q = p[n++]; q.type = PRIM_ELL; q.material = mat; q.yaw = 0; q.c = c; q.r = r; q.cut = 0;
    }
};

inline const InteriorObj& interior_obj() {
    static InteriorObj io = [] {
        InteriorObj o;
        // dashboard main mass (top at y=-0.34, far edge z=1.72)
        o.add_box({0.0f, -0.72f, 1.10f}, {1.50f, 0.38f, 0.62f}, 0.0f, 20);
        // dash near lip (hidden below frame, gives edge silhouette)
        o.add_box({0.0f, -0.48f, 0.62f}, {1.50f, 0.06f, 0.16f}, 0.0f, 21);
        // instrument binnacle hood (pokes into view above dash, left)
        o.add_box({-0.42f, -0.195f, 0.80f}, {0.22f, 0.035f, 0.14f}, 0.05f, 22);
        // gauge face (emissive), just in front of hood, under its lip
        o.add_box({-0.42f, -0.215f, 0.62f}, {0.15f, 0.038f, 0.012f}, 0.05f, 30);
        // center stack / console
        o.add_box({0.34f, -0.63f, 0.95f}, {0.26f, 0.30f, 0.45f}, -0.06f, 20);
        // steering wheel: ring of spheres, tilted back, closer to driver
        {
            const Vec3 wc(-0.42f, -0.325f, 0.60f);
            const float R = 0.185f, TUBE = 0.031f;
            const float tilt = 0.455f;  // rad
            const float ct = std::cos(tilt), st = std::sin(tilt);
            for (int i = 0; i < 30; i++) {
                float a = i * (6.2831853f / 30.0f);
                Vec3 off(std::cos(a) * R, std::sin(a) * R * ct, -std::sin(a) * R * st);
                o.add_ell(wc + off, {TUBE, TUBE, TUBE}, 23);
            }
            // hub
            o.add_ell(wc, {0.055f, 0.05f, 0.035f}, 23);
            // spokes
            o.add_box(wc + Vec3(-0.095f, 0.0f, -0.02f), {0.075f, 0.016f, 0.014f}, 0.0f, 24);
            o.add_box(wc + Vec3(0.095f, 0.0f, -0.02f), {0.075f, 0.016f, 0.014f}, 0.0f, 24);
            o.add_box(wc + Vec3(0.0f, -0.10f, 0.01f), {0.016f, 0.075f, 0.014f}, 0.0f, 24);
        }
        // A-pillars
        o.add_box({-0.86f, 0.16f, 1.12f}, {0.055f, 0.62f, 0.10f}, 0.20f, 25);
        o.add_box({0.86f, 0.16f, 1.12f}, {0.055f, 0.62f, 0.10f}, -0.20f, 25);
        // roof header
        o.add_box({0.0f, 0.475f, 1.18f}, {1.70f, 0.16f, 0.30f}, 0.0f, 26);
        // rear-view mirror
        o.add_box({0.10f, 0.155f, 1.02f}, {0.155f, 0.048f, 0.018f}, 0.07f, 27);
        o.add_box({0.10f, 0.265f, 1.03f}, {0.022f, 0.075f, 0.014f}, 0.0f, 27);
        // door cards
        o.add_box({-1.12f, -0.55f, 0.75f}, {0.30f, 0.45f, 0.55f}, 0.12f, 28);
        o.add_box({1.12f, -0.55f, 0.75f}, {0.30f, 0.45f, 0.55f}, -0.12f, 28);
        return o;
    }();
    return io;
}

inline bool trace_interior(const Vec3& ro, const Vec3& rd, float tmax, Hit& hit) {
    const InteriorObj& io = interior_obj();
    bool any = false;
    float cur = tmax;
    for (int i = 0; i < io.n; i++) {
        const Prim& pr = io.p[i];
        float a, b;
        if (!prim_aabb(pr, ro, rd, 0.0f, cur, a, b)) continue;
        float t; float u = 0, v = 0; float nn[3];
        bool h = false;
        if (pr.type == PRIM_BOX) h = hit_box(pr, ro, rd, 0.0f, cur, t, nn);
        else if (pr.type == PRIM_CYL) h = hit_cyl(pr, ro, rd, 0.0f, cur, t, u, v);
        else h = hit_ell(pr, ro, rd, 0.0f, cur, t, nn);
        if (h && t < cur) {
            cur = t;
            hit.t = t;
            hit.p = ro + rd * t;
            hit.n = (pr.type == PRIM_BOX) ? Vec3(nn[0], nn[1], nn[2])
                    : (pr.type == PRIM_ELL) ? normalize(Vec3(nn[0], nn[1], nn[2]))
                    : normalize(Vec3(hit.p.x - pr.c.x, 0.3f, hit.p.z - pr.c.z));
            hit.prim = i;
            hit.material = pr.material;
            hit.u = u; hit.v = v;
            any = true;
        }
    }
    return any;
}

// interior shading in camera space; Scam = sun dir in camera space
inline Vec3 shade_interior(const Hit& h, const Vec3& rd, const Vec3& Scam) {
    Vec3 col(0, 0, 0);
    int m = h.material;

    if (m == 30) {
        // emissive gauges: two circles in local box coords
        Vec3 lp = h.p - Vec3(-0.42f, -0.215f, 0.62f);
        // gauge centers
        float g1 = length2(Vec3((lp.x + 0.062f) / 0.045f, lp.y / 0.036f, 0));
        float g2 = length2(Vec3((lp.x - 0.056f) / 0.038f, lp.y / 0.033f, 0));
        float glow = std::max(std::exp(-g1 * 1.4f), std::exp(-g2 * 1.6f) * 0.8f);
        float ticks = 0.75f + 0.25f * std::sin(lp.x * 90.0f);
        Vec3 warm(1.0f, 0.78f, 0.46f);
        col = warm * (0.14f + 0.55f * glow) * ticks;
        col += Vec3(1.0f, 0.35f, 0.12f) * 0.22f * std::exp(-length2(Vec3((lp.x - 0.062f) / 0.022f, (lp.y + 0.015f) / 0.015f, 0)));
        return col;
    }

    // base albedos
    if (m == 20) {        // dashboard plastic
        float n1 = vnoise(h.p.x * 60.0f, h.p.y * 60.0f, h.p.z * 60.0f);
        col = Vec3(0.062f, 0.057f, 0.054f) * (0.8f + 0.5f * n1);
    } else if (m == 21) { // dash top (slightly lighter, catches sky)
        float n1 = vnoise(h.p.x * 90.0f, h.p.y * 90.0f, h.p.z * 90.0f);
        col = Vec3(0.065f, 0.058f, 0.052f) * (0.85f + 0.4f * n1);
    } else if (m == 22) { // binnacle hood
        col = Vec3(0.058f, 0.055f, 0.052f);
    } else if (m == 23) { // wheel rim (leather)
        float n1 = vnoise(h.p.x * 140.0f, h.p.y * 140.0f, h.p.z * 140.0f);
        col = Vec3(0.060f, 0.055f, 0.052f) * (0.8f + 0.5f * n1);
    } else if (m == 24) { // spokes (satin chrome)
        col = Vec3(0.30f, 0.29f, 0.28f);
    } else if (m == 25) { // A-pillar trim
        col = Vec3(0.045f, 0.043f, 0.042f);
    } else if (m == 26) { // roof header
        col = Vec3(0.075f, 0.072f, 0.068f);
    } else if (m == 27) { // mirror housing
        col = Vec3(0.040f, 0.038f, 0.037f);
    } else if (m == 27) {
        // mirror: dark housing with faint rear-view gradient (rear window sky)
        Vec3 lp2 = h.p - Vec3(0.10f, 0.155f, 1.02f);
        float gy = clampf(lp2.y / 0.048f * 0.5f + 0.5f, 0.0f, 1.0f);
        col = lerp(Vec3(0.070f, 0.068f, 0.066f), Vec3(0.48f, 0.42f, 0.36f), std::pow(gy, 1.5f));
        // dim warm strip: road seen in mirror
        col += Vec3(0.34f, 0.20f, 0.11f) * smoothstepf(0.20f, 0.0f, gy) * 0.7f;
    } else {              // door cards
        col = Vec3(0.050f, 0.046f, 0.044f);
    }

    float ndl = dot(h.n, Scam);
    float wrap = std::max(0.0f, ndl);
    // warm sun rim on left-facing surfaces (sun front-left in world)
    Vec3 sunw(1.0f, 0.50f, 0.22f);
    Vec3 direct = sunw * (wrap * 2.2f);
    // sky ambient through windshield (bright above, warm below)
    float skyf = clampf(h.n.y * 0.5f + 0.5f, 0.0f, 1.0f);
    Vec3 amb = lerp(Vec3(0.34f, 0.25f, 0.19f), Vec3(0.50f, 0.56f, 0.68f), skyf) * 0.46f;
    // road bounce (warm from sunset ground)
    Vec3 bounce = Vec3(0.50f, 0.30f, 0.15f) * clampf(-h.n.y * 0.6f + 0.25f, 0.0f, 1.0f) * 0.26f;

    // specular
    float spec = 0.0f;
    if (m == 24 || m == 21 || m == 23) {
        Vec3 hv = normalize(Scam - rd);
        float ndh = std::max(0.0f, dot(h.n, hv));
        float sp = std::pow(ndh, m == 24 ? 90.0f : 40.0f);
        spec = sp * (m == 24 ? 1.4f : 0.35f);
        // fresnel edge sheen
        float fr = std::pow(1.0f - std::fabs(dot(h.n, -rd)), 4.0f);
        spec += fr * (m == 23 ? 0.5f : 0.22f);
    }

    col = col * (direct + amb + bounce) + sunw * spec * clampf(wrap + 0.3f, 0.0f, 1.0f) * 0.8f;

    // glossy sky/sunset reflection (fresnel) — dash top, wheel rim, chrome
    float fres = std::pow(1.0f - std::fabs(dot(h.n, -rd)), 4.0f);
    float gloss = (m == 24) ? 0.55f : (m == 23) ? 0.46f : (m == 21 || m == 20) ? 0.15f : 0.12f;
    if (fres * gloss > 0.002f) {
        Vec3 refl = reflect_dir(rd, h.n);
        if (refl.y < -0.05f) refl.y = -0.05f;   // keep above dashboard bounce
        Vec3 skyc = sky_color(normalize(refl), Scam);
        col += skyc * (fres * gloss);
    }
    return col;
}

// ---------------- volumetrics: fog + god rays ----------------
struct VolOut { Vec3 inscatter; float trans; };

inline VolOut volumetrics(const Scene& sc, const Vec3& ro, const Vec3& rd, float tmax,
                          const Vec3& S, u32 jitter, int steps) {
    VolOut out;
    out.trans = 1.0f;
    out.inscatter = Vec3(0);

    float end = std::min(tmax, 220.0f);
    if (end < 0.5f) return out;

    float g = 0.72f;
    float cosang = dot(rd, S);
    float phaseHG = (1.0f - g * g) /
                    (12.566f * std::pow(1.0f + g * g - 2.0f * g * cosang, 1.5f));
    float phaseIso = 1.0f / 12.566f;
    float phase = phaseHG * 1.15f + phaseIso * 0.35f;

    Vec3 sun = sun_color() * 0.22f;   // scaled scatter
    Vec3 amb_col(0.30f, 0.36f, 0.50f);

    float dt = end / steps;
    float t = dt * (0.15f + 0.85f * (jitter & 1023) / 1023.0f);
    float T = 1.0f;
    Vec3 acc(0, 0, 0);

    for (int i = 0; i < steps; i++) {
        Vec3 p = ro + rd * t;
        // density
        float hfall = std::exp(-std::max(p.y, 0.0f) / 42.0f);
        float wisp = 0.65f + 0.7f * fbm3(p * 0.045f, 2);
        float ground_mist = 0.30f * std::exp(-std::max(p.y, 0.0f) / 3.5f) *
                            (0.5f + 0.9f * fbm3(p * 0.11f + Vec3(0, 0, 7.7f), 2));
        float dens = 0.0058f * hfall * wisp + ground_mist * 0.0075f;

        float dT = std::exp(-dens * dt);
        // sun shadow at this sample (half-res pass anyway)
        float sh = sun_shadow(sc, p, S, 95.0f) ? 1.0f : 0.0f;
        // soft: add a bit of wrap by sampling once only (cheap)
        Vec3 scat = sun * (phase * sh) + amb_col * (phaseIso * 6.0f) * 0.30f;
        // integrate: inscatter += T * scat * dens * dt * (1-dT)/(dens*dt) ~ T*scat*(1-dT)
        acc += T * scat * (1.0f - dT);
        T *= dT;
        if (T < 0.004f) break;
        t += dt;
        if (t > end) break;
    }
    out.inscatter = acc;
    out.trans = T;
    return out;
}

// cheap glass layer: windshield reflection ghost + dirt glow (screen-space)
inline Vec3 windshield_layer(const Vec3& rd, const Vec3& S, const Vec3& interior_glow_ref,
                             float screen_y, float glass_t) {
    Vec3 col(0, 0, 0);
    // (kept simple: called after main shading in render loop with approximations)
    (void)rd; (void)S; (void)interior_glow_ref; (void)screen_y; (void)glass_t;
    return col;
}
